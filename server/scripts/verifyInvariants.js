import { GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import { pathToFileURL } from 'node:url';
import { pool } from '../src/infrastructure/postgres.js';
import { sqsClient, QUEUE_DEFINITIONS } from '../src/infrastructure/sqs/client.js';
import { openSearchClient } from '../src/infrastructure/opensearch/client.js';
import {
  getPropertiesIndexAlias,
  getServicesIndexAlias,
} from '../src/infrastructure/opensearch/mappings.js';
import { env } from '../src/config/env.js';

/**
 * Evaluate all Step 13C, Step 14A, Step 14B, Step 14C, Step 7b, and Phase F0 database, payment-provider, search, and queue invariants once.
 * Returns { allPassed, results: Array<{ id, name, passed, count, detail, transient }> }.
 */
export async function checkAllInvariants({
  dbPool = pool,
  sqs = sqsClient,
  queues = QUEUE_DEFINITIONS,
  mockStatsUrl = `${env.PAYMENT_PROVIDER_URL.replace(/\/+$/, '')}/stats`,
  requireMockStats = process.env.ENABLE_MOCK_STATS === 'true' || process.argv.includes('--require-mock-stats'),
  osClient = openSearchClient,
  indexPrefix = env.OPENSEARCH_INDEX_PREFIX,
  requireSearch = process.env.ENABLE_SEARCH_INVARIANTS === 'true',
  staleSeconds = env.SAGA_STALE_SECONDS,
} = {}) {
  const results = [];

  // 1. No overlapping active reservations for any exclusive resource
  const overlapRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM reservations r1
    JOIN reservations r2
      ON r1.id < r2.id
     AND r1.resource_id = r2.resource_id
     AND r1.during && r2.during
    WHERE r1.is_exclusive = true
      AND r2.is_exclusive = true
      AND r1.status IN ('HELD', 'PAYMENT_PENDING', 'CONFIRMED')
      AND r2.status IN ('HELD', 'PAYMENT_PENDING', 'CONFIRMED');
  `);
  const overlapCount = overlapRes.rows[0].cnt;
  results.push({
    id: 'exclusive_no_overlap',
    name: 'No overlapping active reservations for exclusive resources',
    passed: overlapCount === 0,
    count: overlapCount,
    transient: false,
    detail: overlapCount === 0 ? '0 overlapping pairs' : `${overlapCount} overlapping exclusive reservation pair(s)`,
  });

  // 2. Capacity reserved never exceeds capacity and equals SUM(quantity) of active reservations
  const capRes = await dbPool.query(`
    WITH active_sums AS (
      SELECT resource_id AS service_id, slot, COALESCE(SUM(quantity), 0)::int AS active_qty
      FROM reservations
      WHERE resource_type = 'SERVICE'
        AND is_exclusive = false
        AND status IN ('HELD', 'PAYMENT_PENDING', 'CONFIRMED')
      GROUP BY resource_id, slot
    ),
    violations AS (
      SELECT sc.service_id, sc.slot, 'bounds' AS reason
      FROM service_capacity sc
      WHERE sc.reserved < 0 OR sc.reserved > sc.capacity
      UNION ALL
      SELECT sc.service_id, sc.slot, 'reserved_mismatch' AS reason
      FROM service_capacity sc
      LEFT JOIN active_sums a ON a.service_id = sc.service_id AND a.slot = sc.slot
      WHERE sc.reserved != COALESCE(a.active_qty, 0)
      UNION ALL
      SELECT a.service_id, a.slot, 'missing_capacity_row' AS reason
      FROM active_sums a
      LEFT JOIN service_capacity sc ON sc.service_id = a.service_id AND sc.slot = a.slot
      WHERE sc.id IS NULL
    )
    SELECT COUNT(*)::int AS cnt FROM violations;
  `);
  const capViolations = capRes.rows[0].cnt;
  results.push({
    id: 'capacity_consistency',
    name: 'Capacity reserved within bounds and equals sum of active reservation quantities',
    passed: capViolations === 0,
    count: capViolations,
    transient: false,
    detail: capViolations === 0 ? '0 capacity inconsistencies' : `${capViolations} service_capacity mismatch(es)`,
  });

  // 3. Every CONFIRMED order has all its items CONFIRMED and exactly one SUCCESS payment
  const confirmedRes = await dbPool.query(`
    SELECT
      (
        SELECT COUNT(*)::int
        FROM orders o
        JOIN order_items oi ON oi.order_id = o.id
        LEFT JOIN reservations r
          ON r.order_item_id = oi.id
         AND r.status = 'CONFIRMED'
        WHERE o.status = 'CONFIRMED'
          AND r.id IS NULL
      ) AS missing_res_cnt,
      (
        SELECT COUNT(*)::int
        FROM orders o
        WHERE o.status = 'CONFIRMED'
          AND (
            (SELECT COUNT(*) FROM payments p WHERE p.order_id = o.id AND p.status = 'SUCCESS') != 1
            OR EXISTS (
              SELECT 1 FROM payments p
              WHERE p.order_id = o.id AND p.status IN ('CREATED', 'PENDING', 'PROCESSING')
            )
          )
      ) AS bad_pay_cnt;
  `);
  const badConfirmedCount = confirmedRes.rows[0].missing_res_cnt + confirmedRes.rows[0].bad_pay_cnt;
  results.push({
    id: 'confirmed_order_integrity',
    name: 'Every CONFIRMED order has all items CONFIRMED and exactly one SUCCESS payment',
    passed: badConfirmedCount === 0,
    count: badConfirmedCount,
    transient: false,
    detail:
      badConfirmedCount === 0
        ? 'All CONFIRMED orders consistent'
        : `missing_confirmed_res=${confirmedRes.rows[0].missing_res_cnt}, bad_payment=${confirmedRes.rows[0].bad_pay_cnt}`,
  });

  // 4. Order total equals sum of its snapshot order_items (Change #3)
  const orderTotalRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM orders o
    LEFT JOIN (
      SELECT order_id, COALESCE(SUM(unit_price_minor::bigint * quantity::bigint), 0)::bigint AS item_sum
      FROM order_items
      GROUP BY order_id
    ) s ON s.order_id = o.id
    WHERE o.total_amount_minor != COALESCE(s.item_sum, 0);
  `);
  const badOrderTotals = orderTotalRes.rows[0].cnt;
  results.push({
    id: 'order_total_matches_snapshots',
    name: 'Order total equals sum of its snapshot order_items',
    passed: badOrderTotals === 0,
    count: badOrderTotals,
    transient: false,
    detail: badOrderTotals === 0 ? '0 total mismatches' : `${badOrderTotals} order(s) disagree with order_items sum`,
  });

  // 5. Payment amount equals order total (Change #3)
  const payAmtRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM payments p
    JOIN orders o ON o.id = p.order_id
    WHERE p.amount_minor != o.total_amount_minor;
  `);
  const badPayAmtCount = payAmtRes.rows[0].cnt;
  results.push({
    id: 'payment_amount_matches_order',
    name: 'Payment amount equals order total',
    passed: badPayAmtCount === 0,
    count: badPayAmtCount,
    transient: false,
    detail: badPayAmtCount === 0 ? '0 amount mismatches' : `${badPayAmtCount} payment(s) differ from order total`,
  });

  // 6. Provider charges (mock stats) equal payments sent to provider (Change #3)
  const dbProviderRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM payments
    WHERE provider_reference IS NOT NULL
      AND status IN ('PROCESSING', 'SUCCESS', 'FAILED', 'PARTIALLY_REFUNDED', 'REFUNDED');
  `);
  const dbProviderCharges = dbProviderRes.rows[0].cnt;
  let mockStatsResult = {
    id: 'provider_charges_match_db',
    name: 'Provider charges (mock stats) equal payments sent to provider',
    passed: true,
    count: 0,
    transient: true,
    detail: `skipped mock stats (${mockStatsUrl} unavailable)`,
  };
  try {
    const resp = await fetch(mockStatsUrl, { signal: AbortSignal.timeout(3000) });
    if (resp.ok) {
      const stats = await resp.json();
      const diff = Math.abs((stats.chargesCount ?? 0) - dbProviderCharges);
      mockStatsResult = {
        id: 'provider_charges_match_db',
        name: 'Provider charges (mock stats) equal payments sent to provider',
        passed: diff === 0,
        count: diff,
        transient: true,
        detail: `mock chargesCount=${stats.chargesCount}, db provider-backed payments=${dbProviderCharges}`,
      };
    } else if (requireMockStats) {
      mockStatsResult = {
        id: 'provider_charges_match_db',
        name: 'Provider charges (mock stats) equal payments sent to provider',
        passed: false,
        count: 1,
        transient: true,
        detail: `mock /stats returned HTTP ${resp.status} while required`,
      };
    }
  } catch (err) {
    if (requireMockStats) {
      mockStatsResult = {
        id: 'provider_charges_match_db',
        name: 'Provider charges (mock stats) equal payments sent to provider',
        passed: false,
        count: 1,
        transient: true,
        detail: `failed querying ${mockStatsUrl}: ${err.message}`,
      };
    }
  }
  results.push(mockStatsResult);

  // 7. No payment in SUCCESS with a FAILED order (refunded payments have status REFUNDED)
  const unrefundedRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM payments p
    JOIN orders o ON o.id = p.order_id
    WHERE o.status = 'FAILED'
      AND p.status = 'SUCCESS';
  `);
  const unrefundedCount = unrefundedRes.rows[0].cnt;
  results.push({
    id: 'no_unrefunded_success_on_failed_order',
    name: 'No payment in SUCCESS with a FAILED order unless refunded',
    passed: unrefundedCount === 0,
    count: unrefundedCount,
    transient: true,
    detail:
      unrefundedCount === 0
        ? '0 unrefunded SUCCESS payments on FAILED orders'
        : `${unrefundedCount} SUCCESS payment(s) on FAILED order waiting for/missing refund`,
  });

  // 8. No HELD reservation past its expiry (after hold sweeper has run)
  const expiredHeldRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM reservations
    WHERE status = 'HELD'
      AND hold_expires_at <= now();
  `);
  const expiredHeldCount = expiredHeldRes.rows[0].cnt;
  results.push({
    id: 'no_expired_held_reservations',
    name: 'No HELD reservation past its expiry',
    passed: expiredHeldCount === 0,
    count: expiredHeldCount,
    transient: true,
    detail:
      expiredHeldCount === 0
        ? '0 expired HELD reservations'
        : `${expiredHeldCount} HELD reservation(s) past hold_expires_at`,
  });

  // 9. No non-terminal sagas beyond stale threshold (Change #3)
  const staleSagaRes = await dbPool.query(
    `
      SELECT COUNT(*)::int AS cnt
      FROM saga_instances
      WHERE state NOT IN ('COMPLETED', 'FAILED', 'CANCELLED')
        AND updated_at <= now() - make_interval(secs => $1);
    `,
    [staleSeconds],
  );
  const staleSagas = staleSagaRes.rows[0].cnt;
  results.push({
    id: 'no_stale_non_terminal_sagas',
    name: `No non-terminal sagas beyond stale threshold (${staleSeconds}s)`,
    passed: staleSagas === 0,
    count: staleSagas,
    transient: true,
    detail: staleSagas === 0 ? '0 stale sagas' : `${staleSagas} stale non-terminal saga(s)`,
  });

  // 10. Outbox rows all published
  const outboxRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM outbox
    WHERE published_at IS NULL;
  `);
  const unpublishedOutbox = outboxRes.rows[0].cnt;
  results.push({
    id: 'outbox_all_published',
    name: 'Outbox rows all published',
    passed: unpublishedOutbox === 0,
    count: unpublishedOutbox,
    transient: true,
    detail: unpublishedOutbox === 0 ? '0 unpublished outbox rows' : `${unpublishedOutbox} unpublished outbox row(s)`,
  });

  // 11. All SQS DLQs empty
  let totalDlqMessages = 0;
  const dlqDetails = [];
  for (const [key, def] of Object.entries(queues)) {
    const attrRes = await sqs.send(
      new GetQueueAttributesCommand({
        QueueUrl: def.dlqUrl,
        AttributeNames: ['ApproximateNumberOfMessages', 'ApproximateNumberOfMessagesNotVisible'],
      }),
    );
    const visible = Number(attrRes.Attributes?.ApproximateNumberOfMessages || 0);
    const notVisible = Number(attrRes.Attributes?.ApproximateNumberOfMessagesNotVisible || 0);
    const sum = visible + notVisible;
    totalDlqMessages += sum;
    if (sum > 0) {
      dlqDetails.push(`${key}=${sum}`);
    }
  }
  results.push({
    id: 'dlqs_empty',
    name: 'All SQS dead-letter queues empty',
    passed: totalDlqMessages === 0,
    count: totalDlqMessages,
    transient: true,
    detail: totalDlqMessages === 0 ? '0 DLQ messages' : `Non-empty DLQs: ${dlqDetails.join(', ')}`,
  });

  // 12. Cancelled orders never retain HELD, PAYMENT_PENDING, or CONFIRMED reservations (Step 14A)
  const cancelledActiveRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM reservations r
    JOIN order_items oi ON oi.id = r.order_item_id
    JOIN orders o ON o.id = oi.order_id
    LEFT JOIN saga_instances s ON s.order_id = o.id
    WHERE r.status IN ('HELD', 'PAYMENT_PENDING', 'CONFIRMED')
      AND (
        o.status = 'CANCELLED'
        OR (
          o.status = 'CANCELLING'
          AND COALESCE((s.context->'cancellation'->>'reservations_released')::boolean, false) = true
        )
      );
  `);
  const cancelledActiveCount = cancelledActiveRes.rows[0].cnt;
  results.push({
    id: 'cancelled_order_no_active_reservations',
    name: 'Cancelled orders have zero active reservations',
    passed: cancelledActiveCount === 0,
    count: cancelledActiveCount,
    transient: false,
    detail:
      cancelledActiveCount === 0
        ? '0 active reservations on cancelled orders'
        : `${cancelledActiveCount} active reservation(s) still held/confirmed on cancelled order`,
  });

  // 13. Refund totals never exceed payment amount and payment refund statuses match SUCCEEDED sums (Step 14A)
  const refundConsistencyRes = await dbPool.query(`
    WITH refund_sums AS (
      SELECT
        payment_id,
        COALESCE(SUM(CASE WHEN status = 'SUCCEEDED' THEN amount_minor ELSE 0 END), 0)::bigint AS succeeded_minor,
        COALESCE(SUM(CASE WHEN status IN ('PENDING', 'SUCCEEDED') THEN amount_minor ELSE 0 END), 0)::bigint AS reserved_minor
      FROM refunds
      GROUP BY payment_id
    )
    SELECT COUNT(*)::int AS cnt
    FROM payments p
    LEFT JOIN refund_sums rs ON rs.payment_id = p.id
    WHERE COALESCE(rs.reserved_minor, 0) > p.amount_minor
       OR (p.status = 'REFUNDED' AND COALESCE(rs.succeeded_minor, 0) <> p.amount_minor)
       OR (
            p.status = 'PARTIALLY_REFUNDED'
            AND (COALESCE(rs.succeeded_minor, 0) <= 0 OR COALESCE(rs.succeeded_minor, 0) >= p.amount_minor)
          )
       OR (p.status = 'SUCCESS' AND COALESCE(rs.succeeded_minor, 0) > 0);
  `);
  const badRefundCount = refundConsistencyRes.rows[0].cnt;
  results.push({
    id: 'refund_totals_consistent_with_payments',
    name: 'Refund sums never exceed payment amount and match payment statuses',
    passed: badRefundCount === 0,
    count: badRefundCount,
    transient: false,
    detail:
      badRefundCount === 0
        ? 'All payment refund totals consistent'
        : `${badRefundCount} payment(s) have inconsistent refund sums or status`,
  });

  // 14. No orders stuck in CANCELLING past stale threshold (Step 14A)
  const staleCancellingRes = await dbPool.query(
    `
      SELECT COUNT(*)::int AS cnt
      FROM orders
      WHERE status = 'CANCELLING'
        AND updated_at <= now() - make_interval(secs => $1);
    `,
    [staleSeconds],
  );
  const staleCancellingCount = staleCancellingRes.rows[0].cnt;
  results.push({
    id: 'no_stale_cancelling_orders',
    name: `No orders stuck in CANCELLING past stale threshold (${staleSeconds}s)`,
    passed: staleCancellingCount === 0,
    count: staleCancellingCount,
    transient: true,
    detail:
      staleCancellingCount === 0
        ? '0 stale CANCELLING orders'
        : `${staleCancellingCount} order(s) stuck in CANCELLING beyond ${staleSeconds}s`,
  });

  // 15. Every SUSPENDED property/service is absent from the OpenSearch index (Step 14B)
  const suspendedListingsRes = await dbPool.query(`
    SELECT
      ARRAY(SELECT id::text FROM properties WHERE status = 'SUSPENDED') AS prop_ids,
      ARRAY(SELECT id::text FROM services WHERE status = 'SUSPENDED') AS svc_ids;
  `);
  const suspendedPropIds = suspendedListingsRes.rows[0]?.prop_ids || [];
  const suspendedSvcIds = suspendedListingsRes.rows[0]?.svc_ids || [];

  let searchSuspendedResult = {
    id: 'suspended_listings_absent_from_search',
    name: 'Every suspended listing is absent from the OpenSearch index',
    passed: true,
    count: 0,
    transient: true,
    detail: '0 suspended listings in PostgreSQL',
  };

  if (suspendedPropIds.length > 0 || suspendedSvcIds.length > 0) {
    if (!osClient) {
      searchSuspendedResult = {
        ...searchSuspendedResult,
        passed: !requireSearch,
        count: requireSearch ? 1 : 0,
        detail: requireSearch
          ? 'OpenSearch disabled while ENABLE_SEARCH_INVARIANTS=true'
          : 'skipped search index check (OpenSearch disabled)',
      };
    } else {
      try {
        let hitsFound = 0;
        const countIdsInIndex = async (indexAlias, ids) => {
          if (ids.length === 0) return 0;
          try {
            const osRes = await osClient.search({
              index: indexAlias,
              body: {
                query: { ids: { values: ids } },
                size: 0,
              },
            });
            const hitsTotal = osRes.body ? osRes.body.hits?.total : osRes.hits?.total;
            return typeof hitsTotal === 'object' ? Number(hitsTotal.value || 0) : Number(hitsTotal || 0);
          } catch (err) {
            if (err.meta?.statusCode === 404 || err.statusCode === 404) {
              return 0;
            }
            throw err;
          }
        };

        const propHits = await countIdsInIndex(
          getPropertiesIndexAlias(indexPrefix),
          suspendedPropIds,
        );
        const svcHits = await countIdsInIndex(
          getServicesIndexAlias(indexPrefix),
          suspendedSvcIds,
        );
        hitsFound = propHits + svcHits;

        searchSuspendedResult = {
          ...searchSuspendedResult,
          passed: hitsFound === 0,
          count: hitsFound,
          detail:
            hitsFound === 0
              ? `0 suspended listing(s) present across OpenSearch aliases (${suspendedPropIds.length} prop, ${suspendedSvcIds.length} svc suspended)`
              : `${hitsFound} suspended listing(s) still present in OpenSearch (properties=${propHits}, services=${svcHits})`,
        };
      } catch (err) {
        searchSuspendedResult = {
          ...searchSuspendedResult,
          passed: !requireSearch,
          count: requireSearch ? 1 : 0,
          detail: requireSearch
            ? `OpenSearch check failed: ${err.message}`
            : `skipped OpenSearch check (unavailable: ${err.message})`,
        };
      }
    }
  }
  results.push(searchSuspendedResult);

  // 16. Every admin/moderation state in recent DB records has a matching audit_logs row and valid metadata (Step 14B)
  const auditGapRes = await dbPool.query(`
    SELECT
      (
        SELECT COUNT(*)::int
        FROM users u
        WHERE u.status = 'SUSPENDED'
          AND NOT EXISTS (
            SELECT 1 FROM audit_logs al
            WHERE al.entity = 'USER'
              AND al.entity_id = u.id
              AND al.action = 'USER_SUSPEND'
          )
      ) AS missing_user_audits,
      (
        SELECT COUNT(*)::int
        FROM properties p
        WHERE p.status = 'SUSPENDED'
          AND NOT EXISTS (
            SELECT 1 FROM audit_logs al
            WHERE al.entity = 'PROPERTY'
              AND al.entity_id = p.id
              AND al.action = 'PROPERTY_SUSPEND'
          )
      ) AS missing_prop_audits,
      (
        SELECT COUNT(*)::int
        FROM services s
        WHERE s.status = 'SUSPENDED'
          AND NOT EXISTS (
            SELECT 1 FROM audit_logs al
            WHERE al.entity = 'SERVICE'
              AND al.entity_id = s.id
              AND al.action = 'SERVICE_SUSPEND'
          )
      ) AS missing_svc_audits,
      (
        SELECT COUNT(*)::int
        FROM orders o
        WHERE o.cancellation_reason = 'ADMIN'
          AND NOT EXISTS (
            SELECT 1 FROM audit_logs al
            WHERE al.entity = 'ORDER'
              AND al.entity_id = o.id
              AND al.action = 'ORDER_CANCEL'
          )
      ) AS missing_admin_cancel_audits,
      (
        SELECT COUNT(*)::int
        FROM audit_logs al
        WHERE (al.actor_id IS NULL OR al.actor_role IS NULL OR al.request_id IS NULL)
      ) AS malformed_audit_rows;
  `);
  const g = auditGapRes.rows[0];
  const auditGapCount =
    g.missing_user_audits +
    g.missing_prop_audits +
    g.missing_svc_audits +
    g.missing_admin_cancel_audits +
    g.malformed_audit_rows;
  results.push({
    id: 'admin_actions_have_audit_logs',
    name: 'Every admin/moderation state change has a corresponding audit_logs row',
    passed: auditGapCount === 0,
    count: auditGapCount,
    transient: false,
    detail:
      auditGapCount === 0
        ? 'All suspended entities and admin cancellations have audit logs'
        : `missing_user=${g.missing_user_audits}, missing_prop=${g.missing_prop_audits}, missing_svc=${g.missing_svc_audits}, missing_cancel=${g.missing_admin_cancel_audits}, malformed=${g.malformed_audit_rows}`,
  });

  // ------------------------------------------------------------------
  // 17. Step 14C: rating_count & rating_sum match VISIBLE reviews on every listing
  // ------------------------------------------------------------------
  const reviewAggRes = await dbPool.query(`
    WITH prop_agg AS (
      SELECT p.id
      FROM properties p
      LEFT JOIN reviews r
        ON r.resource_type = 'PROPERTY'
       AND r.resource_id = p.id
       AND r.status = 'VISIBLE'
      GROUP BY p.id
      HAVING p.rating_count <> COALESCE(COUNT(r.id), 0)::int
          OR p.rating_sum <> COALESCE(SUM(r.rating), 0)::bigint
    ),
    svc_agg AS (
      SELECT s.id
      FROM services s
      LEFT JOIN reviews r
        ON r.resource_type = 'SERVICE'
       AND r.resource_id = s.id
       AND r.status = 'VISIBLE'
      GROUP BY s.id
      HAVING s.rating_count <> COALESCE(COUNT(r.id), 0)::int
          OR s.rating_sum <> COALESCE(SUM(r.rating), 0)::bigint
    )
    SELECT (SELECT COUNT(*)::int FROM prop_agg) AS prop_mismatches,
           (SELECT COUNT(*)::int FROM svc_agg) AS svc_mismatches
  `);
  const rAgg = reviewAggRes.rows[0] || { prop_mismatches: 0, svc_mismatches: 0 };
  const reviewAggMismatches = Number(rAgg.prop_mismatches) + Number(rAgg.svc_mismatches);
  results.push({
    id: 'review_aggregates_consistent',
    name: 'Listing rating_count and rating_sum equal VISIBLE reviews for every property and service',
    passed: reviewAggMismatches === 0,
    count: reviewAggMismatches,
    transient: false,
    detail:
      reviewAggMismatches === 0
        ? 'All property and service rating aggregates match visible reviews'
        : `prop_mismatches=${rAgg.prop_mismatches}, svc_mismatches=${rAgg.svc_mismatches}`,
  });

  // ------------------------------------------------------------------
  // 18. Step 14C: No review exists for non-CONFIRMED or future order items (+ HIDDEN audit check)
  // ------------------------------------------------------------------
  const ineligibleReviewsRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM reviews r
    JOIN orders o ON o.id = r.order_id
    JOIN order_items oi ON oi.id = r.order_item_id
    WHERE o.status <> 'CONFIRMED'
       OR upper(o.during) > now()
       OR oi.order_id <> r.order_id
       OR oi.resource_type <> r.resource_type
       OR oi.resource_id <> r.resource_id
       OR (
         r.status = 'HIDDEN'
         AND NOT EXISTS (
           SELECT 1
           FROM audit_logs al
           WHERE al.entity = 'REVIEW'
             AND al.entity_id = r.id
             AND al.action = 'REVIEW_HIDE'
         )
       )
  `);
  const ineligibleReviewCount = Number(ineligibleReviewsRes.rows[0]?.cnt || 0);
  results.push({
    id: 'reviews_only_for_completed_confirmed_orders',
    name: 'No review exists for non-CONFIRMED or incomplete bookings (and hidden reviews have audit logs)',
    passed: ineligibleReviewCount === 0,
    count: ineligibleReviewCount,
    transient: false,
    detail: `${ineligibleReviewCount} ineligible or unaudited hidden review(s)`,
  });

  // ------------------------------------------------------------------
  // 19. Step 7b: Order event ownership & package quantity integrity
  // ------------------------------------------------------------------
  const eventPkgRes = await dbPool.query(`
    SELECT (
      SELECT COUNT(*)::int
      FROM orders o
      JOIN events e ON e.id = o.event_id
      WHERE o.event_id IS NOT NULL
        AND o.user_id <> e.customer_id
    ) + (
      SELECT COUNT(*)::int
      FROM package_services ps
      WHERE ps.quantity <= 0
    ) AS cnt
  `);
  const eventPkgViolations = Number(eventPkgRes.rows[0]?.cnt || 0);
  results.push({
    id: 'event_package_order_integrity',
    name: 'Orders linked to saved events match customer ownership and package quantities stay positive',
    passed: eventPkgViolations === 0,
    count: eventPkgViolations,
    transient: false,
    detail: `${eventPkgViolations} event/package integrity violation(s)`,
  });

  // ------------------------------------------------------------------
  // 20. Phase F0: Listing images lifecycle & cover uniqueness
  // ------------------------------------------------------------------
  const imgValidRes = await dbPool.query(`
    SELECT (
      SELECT COUNT(*)::int
      FROM property_images
      WHERE status = 'READY' AND (url IS NULL OR trim(url) = '' OR key NOT LIKE 'properties/%')
    ) + (
      SELECT COUNT(*)::int
      FROM service_images
      WHERE status = 'READY' AND (url IS NULL OR trim(url) = '' OR key NOT LIKE 'services/%')
    ) + (
      SELECT COUNT(*)::int
      FROM (
        SELECT property_id FROM property_images WHERE is_cover = true GROUP BY property_id HAVING COUNT(*) > 1
      ) pc
    ) + (
      SELECT COUNT(*)::int
      FROM (
        SELECT service_id FROM service_images WHERE is_cover = true GROUP BY service_id HAVING COUNT(*) > 1
      ) sc
    ) AS cnt
  `);
  const badImageCount = Number(imgValidRes.rows[0]?.cnt || 0);
  results.push({
    id: 'listing_images_valid',
    name: 'Confirmed READY property and service images have valid URLs, prefixes, and at most one cover image',
    passed: badImageCount === 0,
    count: badImageCount,
    transient: false,
    detail: `${badImageCount} invalid image or duplicate cover violation(s)`,
  });

  // ------------------------------------------------------------------
  // 21. Phase F0: Favorites always reference existing properties or services
  // ------------------------------------------------------------------
  const favOrphanRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM favorites f
    WHERE (
      f.resource_type = 'PROPERTY'
      AND NOT EXISTS (SELECT 1 FROM properties p WHERE p.id = f.resource_id)
    ) OR (
      f.resource_type = 'SERVICE'
      AND NOT EXISTS (SELECT 1 FROM services s WHERE s.id = f.resource_id)
    )
  `);
  const favOrphanCount = Number(favOrphanRes.rows[0]?.cnt || 0);
  results.push({
    id: 'favorites_reference_existing_listings',
    name: 'Every favorites row references an existing property or service',
    passed: favOrphanCount === 0,
    count: favOrphanCount,
    transient: false,
    detail: `${favOrphanCount} orphaned favorite(s)`,
  });

  // ------------------------------------------------------------------
  // 22. Phase F0: Catalog geo coordinates & cover consistency
  // ------------------------------------------------------------------
  const geoValidRes = await dbPool.query(`
    SELECT COUNT(*)::int AS cnt
    FROM properties
    WHERE (latitude IS NULL) <> (longitude IS NULL)
       OR (latitude IS NOT NULL AND (latitude < -90 OR latitude > 90 OR longitude < -180 OR longitude > 180))
  `);
  const badGeoCount = Number(geoValidRes.rows[0]?.cnt || 0);
  results.push({
    id: 'catalog_geo_coordinates_valid',
    name: 'Property latitude/longitude pairs stay symmetric and within Earth bounds',
    passed: badGeoCount === 0,
    count: badGeoCount,
    transient: false,
    detail: `${badGeoCount} invalid coordinate row(s)`,
  });

  return {
    allPassed: results.every((r) => r.passed),
    results,
  };
}

/**
 * Poll checkAllInvariants until all rules pass or timeoutMs expires (Change #3).
 */
export async function verifyInvariantsWithPolling({
  timeoutMs = 45000,
  pollIntervalMs = 1500,
  ...checkOptions
} = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = await checkAllInvariants(checkOptions);

  while (!last.allPassed && Date.now() < deadline) {
    // Immediate abort if any non-transient structural invariant is already violated
    if (last.results.some((r) => !r.passed && !r.transient)) {
      break;
    }
    await new Promise((r) => setTimeout(r, pollIntervalMs));
    last = await checkAllInvariants(checkOptions);
  }

  return last;
}

function parseArgValue(flag, defaultVal) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1]) {
    return Number(process.argv[idx + 1]);
  }
  return defaultVal;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const timeoutMs = parseArgValue('--timeout-ms', 45000);
  const pollIntervalMs = parseArgValue('--poll-interval-ms', 1500);
  const requireMockStats = process.argv.includes('--require-mock-stats') || process.env.ENABLE_MOCK_STATS === 'true';

  verifyInvariantsWithPolling({ timeoutMs, pollIntervalMs, requireMockStats })
    .then(async (report) => {
      console.log('\n=== Nestly Invariant Verification ===');
      for (const r of report.results) {
        const badge = r.passed ? 'PASS' : 'FAIL';
        console.log(`[${badge}] ${r.id}: ${r.name} (${r.detail})`);
      }

      if (!report.allPassed) {
        const failing = report.results.filter((r) => !r.passed).map((r) => r.id);
        console.error(`\nInvariant verification FAILED (${failing.length} failing rule(s): ${failing.join(', ')})`);
        await pool.end().catch(() => {});
        process.exit(1);
      }

      console.log(`\nAll ${report.results.length} invariant checks PASSED.`);
      await pool.end().catch(() => {});
      process.exit(0);
    })
    .catch(async (err) => {
      console.error('Invariant check errored:', err);
      await pool.end().catch(() => {});
      process.exit(1);
    });
}

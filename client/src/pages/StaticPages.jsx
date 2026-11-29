import { Link } from 'react-router-dom';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import './StaticPages.css';

export function AboutPage() {
  useDocumentTitle('About Nestly');
  return (
    <div className="container">
      <article className="static-page">
        <h1>About Nestly</h1>
        <p>
          Nestly brings venues and event services together into one booking and one payment.
          Instead of coordinating separate deposits with a farmhouse host, a caterer, a floral
          decorator, a photographer and a DJ, you can plan your entire celebration in one place.
        </p>
        <h2>Why we built Nestly</h2>
        <ul>
          <li>Transparent per-day venue pricing in INR with zero hidden fees.</li>
          <li>Verified event service providers you can attach directly to your venue dates.</li>
          <li>Atomic booking confirmation backed by PostgreSQL reservations so dates are never double-booked.</li>
        </ul>
        <div className="static-page-cta">
          <Link to="/properties" className="btn btn-teal">Explore venues</Link>
          <Link to="/services" className="btn btn-saffron">Explore event services</Link>
        </div>
      </article>
    </div>
  );
}

export function HowItWorksPage() {
  useDocumentTitle('How Nestly Works');
  return (
    <div className="container">
      <article className="static-page">
        <h1>How Nestly works</h1>
        <h2>1. Discover your venue</h2>
        <p>
          Filter villas, heritage properties, gardens, resorts and banquet halls by city, dates,
          guest capacity, event type and daily rate.
        </p>
        <h2>2. Add event services or a curated package</h2>
        <p>
          Attach catering, floral decoration, custom cakes, photography, videography, music and
          rentals right inside your booking builder. Nestly checks availability per day for every
          chosen service.
        </p>
        <h2>3. Confirm in one checkout</h2>
        <p>
          Pay once in test mode. Nestly reserves the venue and every selected service atomically in
          a single order with an itemized price snapshot.
        </p>
        <div className="static-page-cta">
          <Link to="/" className="btn btn-coral">Start planning</Link>
          <Link to="/register?role=HOST" className="btn btn-secondary">Become a host</Link>
        </div>
      </article>
    </div>
  );
}

export function HelpPage() {
  useDocumentTitle('Help Centre');
  return (
    <div className="container">
      <article className="static-page">
        <h1>Help centre</h1>
        <h2>How does pricing work?</h2>
        <p>
          Every venue rate on Nestly is priced per day in INR. Final order totals (venue days plus
          selected event services) are always calculated on the server and locked into an immutable
          price snapshot before payment.
        </p>
        <h2>Are payments live?</h2>
        <p>
          Nestly currently operates in test payment mode. No real bank cards or UPI accounts are
          charged.
        </p>
        <h2>Cancellations &amp; refunds</h2>
        <p>
          Confirmed bookings can be cancelled from your Trips page. Refund eligibility follows the
          platform cancellation schedule and is processed automatically back to your original test
          payment intent.
        </p>
        <div className="static-page-cta">
          <Link to="/orders" className="btn btn-teal">Go to your trips</Link>
          <Link to="/account" className="btn btn-secondary">Account settings</Link>
        </div>
      </article>
    </div>
  );
}

export function TermsPage() {
  useDocumentTitle('Terms of Service');
  return (
    <div className="container">
      <article className="static-page">
        <h1>Terms of service</h1>
        <p>
          By creating an account or placing a booking on Nestly, you agree to provide accurate
          contact details, respect venue capacity limits, and follow each host&rsquo;s house rules.
        </p>
        <h2>Bookings &amp; reservations</h2>
        <p>
          Availability shown during search is indicative. A reservation is confirmed only when the
          server completes the atomic order and payment confirmation flow.
        </p>
        <h2>Test environment notice</h2>
        <p>
          This deployment runs in test mode for demonstration and learning purposes; no real
          financial transactions are executed.
        </p>
      </article>
    </div>
  );
}

export function PrivacyPage() {
  useDocumentTitle('Privacy Policy');
  return (
    <div className="container">
      <article className="static-page">
        <h1>Privacy policy</h1>
        <p>
          Nestly stores only the data required to operate your account, bookings, favourites and
          reviews. Passwords are salted and hashed with bcrypt, and session refresh tokens are
          stored strictly as SHA-256 hashes inside httpOnly cookies.
        </p>
        <h2>Public vs private details</h2>
        <p>
          Your email address and phone number are never shown publicly on listings or in navigation
          headers. Public host and provider profiles display only business names, display names,
          public avatars and verified ratings.
        </p>
      </article>
    </div>
  );
}

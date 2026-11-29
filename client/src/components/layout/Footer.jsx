import { Link } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { NestlyLogo } from '../common/NestlyLogo.jsx';
import './Footer.css';

export function Footer() {
  return (
    <footer className="site-footer">
      <div className="container">
        <div className="footer-grid">
          <div>
            <NestlyLogo size="sm" />
            <p className="footer-brand-desc">
              Book the venue and every event service — catering, decor, photography, music and more
              — in one simple checkout.
            </p>
          </div>

          <div>
            <h2 className="footer-col-title">Discover</h2>
            <ul className="footer-links">
              <li>
                <Link to="/">Explore Nestly</Link>
              </li>
              <li>
                <Link to="/properties">Venues</Link>
              </li>
              <li>
                <Link to="/services">Event services</Link>
              </li>
              <li>
                <Link to="/#packages">Curated packages</Link>
              </li>
              <li>
                <Link to="/plan">Plan an event</Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="footer-col-title">Host &amp; Provide</h2>
            <ul className="footer-links">
              <li>
                <Link to="/register?role=HOST">Become a venue host</Link>
              </li>
              <li>
                <Link to="/register?role=PROVIDER">Offer event services</Link>
              </li>
              <li>
                <Link to="/how-it-works">How Nestly works</Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="footer-col-title">Company &amp; Support</h2>
            <ul className="footer-links">
              <li>
                <Link to="/about">About Nestly</Link>
              </li>
              <li>
                <Link to="/help">Help centre</Link>
              </li>
              <li>
                <Link to="/terms">Terms of service</Link>
              </li>
              <li>
                <Link to="/privacy">Privacy policy</Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <span>&copy; {new Date().getFullYear()} Nestly Marketplace. All prices shown per day in INR.</span>
          <span className="footer-test-note">
            <ShieldCheck size={14} aria-hidden="true" />
            Payments run in test mode — no real cards are charged.
          </span>
        </div>
      </div>
    </footer>
  );
}

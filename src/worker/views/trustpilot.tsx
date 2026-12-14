/** Trustpilot on the site (14 Dec 2026). Free plan: the official Micro Review Count TrustBox (live count, links to the
 *  profile) plus a "leave a review" link. Trustpilot draws the widget itself, so the numbers are always its own. */
import { raw } from 'hono/html';
import { icon } from '../lib/icons';

export const TRUSTPILOT = {
  businessUnit: '6add2d4191bd82e6106c2c58',
  profile: 'https://www.trustpilot.com/review/ferrnagency.com',
  write: 'https://www.trustpilot.com/evaluate/ferrnagency.com',
  microReviewCount: '5419b6a8b0d04a076446a9ad',
};

/** The widget follows the site's light or dark theme, then Trustpilot's loader draws it (once per page). */
const LOADER = `(function(){var d=document,t=d.documentElement.getAttribute('data-theme')==='light'?'light':'dark';
d.querySelectorAll('.trustpilot-widget').forEach(function(w){w.setAttribute('data-theme',t)});
if(d.getElementById('tp-bootstrap'))return;var s=d.createElement('script');s.id='tp-bootstrap';s.async=true;
s.src='https://widget.trustpilot.com/bootstrap/v5/tp.widget.bootstrap.min.js';d.head.appendChild(s)})();`;

export function TrustpilotStrip({ note }: { note?: string }) {
  return (
    <div class="tp-strip reveal">
      <div class="tp-copy">
        <span class="tp-label">{icon('star', { size: 15 })} Reviewed on Trustpilot</span>
        <p>{note ?? 'Independent reviews from the clients we build for. Our latest: 5 out of 5 for the Ataam healthcare app.'}</p>
      </div>
      <div class="tp-side">
        <div class="trustpilot-widget" data-locale="en-US" data-template-id={TRUSTPILOT.microReviewCount} data-businessunit-id={TRUSTPILOT.businessUnit} data-style-height="24px" data-style-width="100%" data-theme="dark">
          <a href={TRUSTPILOT.profile} target="_blank" rel="noopener">See our reviews on Trustpilot</a>
        </div>
        <div class="tp-links">
          <a href={TRUSTPILOT.profile} target="_blank" rel="noopener">Read the reviews {icon('arrow-up-right', { size: 14 })}</a>
          <a href={TRUSTPILOT.write} target="_blank" rel="noopener">Worked with us? Leave a review {icon('arrow-up-right', { size: 14 })}</a>
        </div>
      </div>
      {raw(`<script>${LOADER}</script>`)}
    </div>
  );
}

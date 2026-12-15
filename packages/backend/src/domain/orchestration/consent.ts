/**
 * Server-side consent detection (spec §10.5). Conservative: a lead is only
 * allowed when the visitor both shares a contact detail and uses an
 * affirmative/intent phrase. Everything here runs on the visitor's own text —
 * never on model output — so the model cannot manufacture consent.
 */

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
// Loose international phone: 7–15 digits with optional +, spaces, dashes, parens.
const PHONE_RE = /(?:\+?\d[\d\s().-]{6,}\d)/g;

const AFFIRMATIVE = [
  'yes',
  'yeah',
  'yep',
  'sure',
  'ok',
  'okay',
  'please do',
  'please contact',
  'contact me',
  'call me',
  'reach me',
  'get in touch',
  'email me',
  'you can reach',
  'you can contact',
  'you can call',
  'feel free to contact',
  'here is my',
  "here's my",
  'my email is',
  'my number is',
  'my phone is',
  'i consent',
  'i agree',
  'sign me up',
];

export interface DetectedContact {
  emails: string[];
  phones: string[];
}

export function extractContacts(text: string): DetectedContact {
  const emails = [...new Set((text.match(EMAIL_RE) ?? []).map((e) => e.toLowerCase()))];
  const phones = [
    ...new Set(
      (text.match(PHONE_RE) ?? [])
        .map((p) => p.trim())
        // Require at least 7 digits so prices/years are not read as phones.
        .filter((p) => (p.replace(/\D/g, '').length >= 7)),
    ),
  ];
  return { emails, phones };
}

export function hasAffirmativeIntent(text: string): boolean {
  const t = text.toLowerCase();
  return AFFIRMATIVE.some((phrase) => t.includes(phrase));
}

export interface ConsentState {
  consent?: boolean;
  contact_shared?: boolean;
  email?: string;
  phone?: string;
  [k: string]: unknown;
}

/**
 * Update consent state from one visitor message. Consent latches on once
 * observed. Contact details are captured as soon as the visitor types them.
 */
export function updateConsent(prev: ConsentState, visitorText: string): ConsentState {
  const { emails, phones } = extractContacts(visitorText);
  const affirmative = hasAffirmativeIntent(visitorText);
  const sharedNow = emails.length > 0 || phones.length > 0;
  const next: ConsentState = { ...prev };
  if (emails[0]) next.email = emails[0];
  if (phones[0]) next.phone = phones[0];
  if (sharedNow) next.contact_shared = true;
  // Consent requires an affirmative phrase AND a contact detail present in the
  // conversation (now or earlier).
  if (affirmative && (sharedNow || prev.contact_shared || prev.email || prev.phone)) {
    next.consent = true;
  }
  return next;
}

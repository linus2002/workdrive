/**
 * Built-in defaults that the app needs whether or not the sample workspace is loaded: the organization's default
 * settings and policies, starter labels and data templates, public-page branding, the "New from template" list,
 * and link option defaults. The sample people, files and history live in ./mockData.js (demo only).
 */

export const LABELS = [
  { id: 'lb-confidential', name: 'Confidential', color: '#DC2626' },
  { id: 'lb-approved', name: 'Approved', color: '#16A34A' },
  { id: 'lb-draft', name: 'Draft', color: '#A16207' },
  { id: 'lb-urgent', name: 'Urgent', color: '#EA580C' },
  { id: 'lb-client', name: 'Client-facing', color: '#1686D9' },
  { id: 'lb-review', name: 'Needs review', color: '#7C3AED' },
];

export const DATA_TEMPLATES = [
  { id: 'dt-invoice', name: 'Invoice', description: 'Payables and receivables.', fields: [
    { id: 'f-invno', name: 'Invoice no.', type: 'text' },
    { id: 'f-vendor', name: 'Vendor', type: 'text' },
    { id: 'f-amount', name: 'Amount', type: 'number' },
    { id: 'f-due', name: 'Due date', type: 'date' },
    { id: 'f-status', name: 'Status', type: 'select', options: ['Unpaid', 'Paid', 'Overdue'] },
  ] },
  { id: 'dt-contract', name: 'Contract', description: 'Agreements with partners, vendors and clients.', fields: [
    { id: 'f-party', name: 'Counterparty', type: 'text' },
    { id: 'f-start', name: 'Start date', type: 'date' },
    { id: 'f-end', name: 'End date', type: 'date' },
    { id: 'f-value', name: 'Contract value', type: 'number' },
    { id: 'f-cstatus', name: 'Status', type: 'select', options: ['Draft', 'Under review', 'Signed', 'Expired'] },
  ] },
  { id: 'dt-filing', name: 'Regulatory filing', description: 'Registrations, permits and agency submissions.', fields: [
    { id: 'f-agency', name: 'Agency', type: 'text' },
    { id: 'f-ref', name: 'Reference no.', type: 'text' },
    { id: 'f-submitted', name: 'Submitted on', type: 'date' },
    { id: 'f-fstatus', name: 'Status', type: 'select', options: ['Preparing', 'Submitted', 'Approved', 'Rejected'] },
  ] },
];

// Look of public pages (shared links, file requests, embeds). Logo null = product logo.
export const BRANDING = {
  enabled: true, logo: null, displayName: '', headerColor: '#FFFFFF', accentColor: '#1686D9', background: 'tint',
  welcomeLink: 'Hi! {sender} from {org} shared this with you. If you have any questions, contact {sender}.',
  welcomeRequest: 'Thanks for helping us out. Files you upload go straight to {sender} at {org} and stay private.',
  footerText: 'Getmeds · Trusted healthcare supply partner', supportEmail: 'support@getmeds.ph', poweredBy: true,
};

export const ORG = {
  name: 'Getmeds',
  domain: 'getmeds.ph',
  quota: 0, // the organization's total storage: 0 = no limit (Admin Console → Storage → Quotas)
  userQuota: 1024 ** 3, // 1 GB per user (kept small so the meter is meaningful)
  policies: {
    externalSharing: true,
    publicLinks: true,
    linkPasswordRequired: false,
    linkExpiryDays: 30,
    downloadRestriction: false,
    allowedDomains: 'getmeds.ph',
    twoFactor: false,
    sessionTimeout: 60,
    trashRetentionDays: 60,
    maxVersions: 25, // older file versions beyond this are discarded
    ocr: true, // read text in images and scanned PDFs so it's searchable
    smartLabels: 'suggest', // 'off' | 'suggest' | 'auto' — rule-based label & field suggestions from file text
    // Data loss prevention. action: 'monitor' (report only) | 'warn' | 'block'; detectors: { id: false } turns one off.
    dlp: { enabled: true, action: 'warn', minSeverity: 'medium', publicLinks: true, external: true, detectors: {} },
    watermarkPublicLinks: false, // force a watermark on every "anyone with the link" share
    fileRequests: true, // members may create upload-only file request links
    guestAccessDays: 30, // new access for people outside the organization expires after this many days (0 = never)
  },
  labels: LABELS,
  dataTemplates: DATA_TEMPLATES,
  branding: BRANDING,
};

const httpUrl = (v) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim() : '');
/**
 * The organization as signed-out pages show it on a server: `org` (the built-in one above) with the server's public
 * info (GET /api/public-info) over it — name, look of public pages, User Agreement / Privacy Policy links, support
 * email and idle sign-out time. The built-in look (footer, support address) stays only while the server's
 * organization has the same name and an admin hasn't changed its branding; otherwise the server's branding is used.
 */
export function withPublicOrg(org, info) {
  if (!info || typeof info !== 'object') return org;
  const name = String(info.name || '').trim() || org.name;
  const sameOrg = name.toLowerCase() === String(org.name || '').toLowerCase();
  const branding = info.brandingCustom || !sameOrg
    ? { ...org.branding, footerText: '', supportEmail: '', ...(info.branding && typeof info.branding === 'object' ? info.branding : {}) }
    : org.branding;
  const minutes = Number(info.sessionTimeout);
  return {
    ...org, name, branding,
    termsUrl: httpUrl(info.termsUrl), privacyUrl: httpUrl(info.privacyUrl), supportEmail: String(info.supportEmail || ''),
    policies: { ...org.policies, ...(Number.isFinite(minutes) && minutes >= 0 && info.sessionTimeout != null ? { sessionTimeout: minutes } : {}) },
  };
}
/**
 * Server mode, before the app renders (src/data/storage/mode.js): the organization every signed-out state starts
 * from (blankState in src/store/DriveStore.jsx copies ORG) becomes the real one, so sign-in, password reset and
 * public pages never show the built-in sample company's name or look.
 */
export function applyPublicOrg(info) {
  const next = withPublicOrg(ORG, info);
  if (next !== ORG) Object.assign(ORG, next);
}

export const TEMPLATES = [
  { id: 'tp1', name: 'Project Proposal', ext: 'docx', category: 'Documents', description: 'Scope, timeline, budget and sign-off sections.', content: 'Project Proposal\n\n1. Overview\n\n2. Objectives\n\n3. Scope\n\n4. Timeline\n\n5. Budget\n\n6. Approval' },
  { id: 'tp2', name: 'Meeting Minutes', ext: 'docx', category: 'Documents', description: 'Attendees, agenda, decisions and action items.', content: 'Meeting Minutes\n\nDate:\nAttendees:\n\nAgenda\n- \n\nDecisions\n- \n\nAction Items\n- ' },
  { id: 'tp3', name: 'Weekly Status Report', ext: 'docx', category: 'Documents', description: 'Progress, risks and next steps for your team.', content: 'Weekly Status Report\n\nHighlights\n\nRisks & Blockers\n\nNext Week' },
  { id: 'tp9', name: 'Resume', ext: 'docx', category: 'Documents', description: 'Experience, education and skills on one page.', content: 'Your Name\n\nemail@example.com · +63 900 000 0000 · City\n\nExperience\nCompany — Job Title (2023–Present)\n- Key achievement\n- Key achievement\n\nEducation\nSchool — Degree (2019–2023)\n\nSkills\n- Skill one\n- Skill two' },
  { id: 'tp10', name: 'Business Letter', ext: 'docx', category: 'Documents', description: 'Formal letter with sender, recipient and sign-off.', content: 'Your Company\n\nStreet Address · City · Phone\n\nDate\n\nRecipient Name\nCompany\nAddress\n\nDear Recipient,\n\nWrite the purpose of your letter here.\n\nSincerely,\n\nYour Name' },
  { id: 'tp11', name: 'Report', ext: 'docx', category: 'Documents', description: 'Introduction, findings and recommendations.', content: 'Report Title\n\nPrepared by · Date\n\nIntroduction\n\nFindings\n\nRecommendations\n\nConclusion' },
  { id: 'tp4', name: 'Budget Tracker', ext: 'xlsx', category: 'Spreadsheets', description: 'Monthly income, expense categories and variance.', sheet: [['Category', 'Budget', 'Actual', 'Variance'], ['Salaries', '42000', '41500', '500'], ['Software', '3200', '3560', '-360'], ['Travel', '2500', '1980', '520']] },
  { id: 'tp5', name: 'Project Timeline', ext: 'xlsx', category: 'Spreadsheets', description: 'Tasks, owners, start and due dates.', sheet: [['Task', 'Owner', 'Start', 'Due', 'Status'], ['Kickoff', 'Alex', 'Nov 3', 'Nov 3', 'Done'], ['Design', 'Sofia', 'Nov 4', 'Nov 14', 'In progress']] },
  { id: 'tp6', name: 'Invoice', ext: 'xlsx', category: 'Spreadsheets', description: 'Itemized invoice with tax and totals.', sheet: [['Item', 'Qty', 'Rate', 'Amount'], ['Consulting', '10', '150', '1500']] },
  { id: 'tp12', name: 'To-do List', ext: 'xlsx', category: 'Spreadsheets', description: 'Tasks with due dates and a done column.', sheet: [['Done', 'Task', 'Due', 'Notes'], ['', 'Plan the week', 'Mon', ''], ['', 'Send the report', 'Wed', ''], ['', 'Team check-in', 'Fri', '']] },
  { id: 'tp13', name: 'Monthly Budget', ext: 'xlsx', category: 'Spreadsheets', description: 'Planned and actual income and expenses.', sheet: [['Category', 'Planned', 'Actual', 'Difference'], ['Income', '50000', '52000', '2000'], ['Rent', '15000', '15000', '0'], ['Food', '8000', '7400', '-600'], ['Transport', '3000', '3350', '350']] },
  { id: 'tp14', name: 'Sales Tracker', ext: 'xlsx', category: 'Spreadsheets', description: 'Deals by customer, stage and value.', sheet: [['Customer', 'Product', 'Stage', 'Value'], ['Acme Pharmacy', 'Supplies', 'Proposal', '120000'], ['City Clinic', 'Equipment', 'Won', '85000']] },
  { id: 'tp7', name: 'Pitch Deck', ext: 'pptx', category: 'Presentations', description: 'Problem, solution, market and team slides.', slides: [{ title: 'Company Name', body: 'One-line pitch' }, { title: 'The Problem', body: 'What pain are we solving?' }, { title: 'Our Solution', body: 'How we solve it' }] },
  { id: 'tp8', name: 'Quarterly Review', ext: 'pptx', category: 'Presentations', description: 'KPIs, highlights and goals for next quarter.', slides: [{ title: 'Quarterly Review', body: 'Q4 2026' }, { title: 'Highlights', body: '• Revenue up 14%\n• Retention 93%' }] },
  { id: 'tp15', name: 'Project Kickoff', ext: 'pptx', category: 'Presentations', description: 'Goals, team, timeline and next steps.', slides: [{ title: 'Project Kickoff', body: 'Project name · Date' }, { title: 'Goals', body: '• Goal one\n• Goal two' }, { title: 'Timeline', body: '• Phase 1\n• Phase 2\n• Launch' }] },
  { id: 'tp16', name: 'Training Session', ext: 'pptx', category: 'Presentations', description: 'Agenda, lessons and a recap.', slides: [{ title: 'Training Session', body: 'Topic · Trainer' }, { title: 'Agenda', body: '• Introduction\n• Lesson\n• Practice\n• Q&A' }] },
  { id: 'tp17', name: 'Product Launch', ext: 'pptx', category: 'Presentations', description: 'Product, audience, pricing and launch plan.', slides: [{ title: 'Product Launch', body: 'Introducing our newest product' }, { title: 'Who it’s for', body: 'Target customers' }, { title: 'Launch Plan', body: '• Announce\n• Promote\n• Sell' }] },
];

/** Fill in link options added later (view-only, download limit, watermark, password). */
export const normalizeLink = (link) => {
  if (!link) return null;
  // Passwords are stored hashed (secretHash, see src/data/storage/secrets.js); a plain `secret` only
  // survives until the start-up migration hashes it.
  const { secret, ...rest } = link;
  return { allowDownload: true, maxDownloads: null, downloads: 0, watermark: false, secretHash: null, ...rest, ...(secret ? { secret } : {}) };
};

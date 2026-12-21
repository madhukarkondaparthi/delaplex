// Content model for the Delaplex CMS. Shared by the API (validation) and the admin UI (forms).
//
// Field types:
//   text, textarea, markdown, number, date, url, boolean, image, file,
//   select   { options: [[value,label]] }            – fixed choices
//   ref      { to: 'collection' }                     – one item from another collection
//   refs     { to: 'collection' }                     – many items from another collection
//   list                                               – list of short strings
//   repeater { fields: [...] }                         – list of objects
//   group    { fields: [...] }                         – nested object

export const INSIGHT_TYPES = [
  ['case-study', 'Case study'], ['white-paper', 'White paper'], ['report', 'Report'],
  ['article', 'Article'], ['news', 'News & events'], ['webinar', 'Webinar']
];
// CMS personas. "content: true" on a collection/page means Content Managers may edit it;
// everything else (services, partners, offices, regions, settings, translations, leads, users) is Administrator-only.
export const ROLES = {
  admin: { label: 'Administrator', desc: 'Full access, including critical configuration: services & capabilities, partners, offices, regions, site settings, translations, leads, subscribers and users.' },
  content: { label: 'Content manager', desc: 'Content updates only: white papers, case studies and other insights, events, page content and the media library (downloads).' }
};
export function canEdit(role, kind, name) {
  if (role === 'admin') return true;
  const def = kind === 'collection' ? collections[name] : singletons[name];
  return !!def?.content;
}
export const IR_SECTIONS = [
  ['financial-results', 'Financial results'], ['annual-reports', 'Annual reports'], ['annual-returns', 'Annual returns'],
  ['quarterly-reports', 'Quarterly reports'], ['shareholding-patterns', 'Shareholding patterns'], ['agm', 'Annual general meeting'],
  ['agm-notices', 'AGM notices'], ['general-meetings', 'General meetings & postal ballot'], ['investor-meets', 'Investor / analyst meetings'],
  ['announcements', 'Corporate announcements'], ['material-events', 'Material events & information'], ['press-releases', 'Press releases'],
  ['ipo', 'Initial public offering (IPO)'], ['policies', 'Corporate policies'], ['shareholder-forms', 'Shareholder documents & forms']
];
export const AWARD_CATEGORIES = [['company', 'Company award'], ['leadership', 'Leadership recognition'], ['partner', 'Partner award'], ['certification', 'Certification']];
export const LANGS = [['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['ja', '日本語']];

const hero = (extra = []) => ({
  name: 'hero', type: 'group', label: 'Page hero', fields: [
    { name: 'eyebrow', type: 'text', label: 'Eyebrow' },
    { name: 'title', type: 'text', label: 'Headline' },
    { name: 'lede', type: 'textarea', label: 'Intro paragraph' },
    { name: 'img', type: 'image', label: 'Hero image', help: 'Shown on the right of the page header (behind the text on phones). Leave empty for the default.' },
    ...extra
  ]
});
const linkFields = [
  { name: 'label', type: 'text', label: 'Label' },
  { name: 'to', type: 'text', label: 'Link (e.g. /services or https://…)', noTranslate: true },
  { name: 'sub', type: 'text', label: 'Sub-label (optional)' }
];

export const collections = {
  pillars: {
    label: 'Service pillars', singular: 'Pillar', group: 'Services', idField: 'id', titleField: 'name',
    help: 'The four top-level service areas. Each has its own landing page at /services/{slug}.',
    fields: [
      { name: 'id', type: 'slug', label: 'URL slug', required: true },
      { name: 'num', type: 'text', label: 'Number label', placeholder: '01' },
      { name: 'name', type: 'text', label: 'Name', required: true },
      { name: 'short', type: 'text', label: 'Short name', help: 'Used in buttons, e.g. “Explore Supply Chain”.' },
      { name: 'tagline', type: 'textarea', label: 'Tagline' },
      { name: 'intro', type: 'textarea', label: 'Intro' },
      { name: 'img', type: 'image', label: 'Image' },
      { name: 'approach', type: 'list', label: 'Approach steps', help: 'Five short steps shown on pillar and capability pages.' },
      { name: 'headline', type: 'text', label: 'Overview headline' },
      { name: 'overview', type: 'markdown', label: 'Overview', help: 'Full page copy shown under the hero. Headings with “## ”, bullets with “- ”.' },
      { name: 'lifecycle', type: 'repeater', label: 'Lifecycle (replaces the approach steps)', help: 'Each step with the question it answers, e.g. Strategy — “How should the workforce operating model work?”', fields: [
        { name: 'step', type: 'text', label: 'Step' }, { name: 'question', type: 'text', label: 'Question it answers' }] },
      { name: 'lifecycleTitle', type: 'text', label: 'Lifecycle heading' },
      { name: 'competencies', type: 'group', label: 'Core competencies matrix', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'lede', type: 'textarea', label: 'Intro' },
        { name: 'columns', type: 'repeater', label: 'Columns', fields: [{ name: 'title', type: 'text', label: 'Column heading' }, { name: 'items', type: 'list', label: 'Competencies' }] }] },
      { name: 'ecosystem', type: 'list', label: 'Technology ecosystem', noTranslate: true, help: 'Platform names; those matching a partner link to its page.' },
      { name: 'services', type: 'list', label: 'End-to-end services' },
      { name: 'faq', type: 'repeater', label: 'FAQ', fields: [
        { name: 'q', type: 'text', label: 'Question' }, { name: 'a', type: 'textarea', label: 'Answer' }] }
    ]
  },
  capabilities: {
    label: 'Capabilities', singular: 'Capability', group: 'Services', idField: 'id', titleField: 'name', subtitleField: 'pillar',
    help: 'Individual services shown at /services/{pillar}/{slug}.',
    fields: [
      { name: 'id', type: 'slug', label: 'URL slug', required: true },
      { name: 'pillar', type: 'ref', to: 'pillars', label: 'Pillar', required: true },
      { name: 'name', type: 'text', label: 'Name', required: true },
      { name: 'summary', type: 'textarea', label: 'Summary', required: true },
      { name: 'headline', type: 'text', label: 'Overview headline' },
      { name: 'stats', type: 'repeater', label: 'Headline figures', fields: [
        { name: 'value', type: 'text', label: 'Value', noTranslate: true }, { name: 'label', type: 'text', label: 'Label' }] },
      { name: 'overview', type: 'markdown', label: 'Overview', help: 'Full page copy: intro, benefits and objectives. Headings with “## ”, bullets with “- ”.' },
      { name: 'manifesto', type: 'group', label: 'Statement band', help: 'Optional bold statement shown right under the page header (e.g. the WMS “30+ years” message).', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'textarea', label: 'Headline' }, { name: 'body', type: 'textarea', label: 'Text' },
        { name: 'measuresTitle', type: 'text', label: 'Measures heading' }, { name: 'measures', type: 'list', label: 'What we measure' },
        { name: 'closing', type: 'text', label: 'Closing line' }, { name: 'closingSub', type: 'text', label: 'Closing sign-off' }] },
      { name: 'challenges', type: 'list', label: 'Challenges' },
      { name: 'offerings', type: 'repeater', label: 'What we deliver', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'desc', type: 'textarea', label: 'Description' }] },
      { name: 'platforms', type: 'list', label: 'Platforms & partners', noTranslate: true },
      { name: 'faq', type: 'repeater', label: 'FAQ', fields: [
        { name: 'q', type: 'text', label: 'Question' }, { name: 'a', type: 'textarea', label: 'Answer' }] },
      { name: 'img', type: 'image', label: 'Page header image', help: 'Optional. Empty = the pillar image.' },
      { name: 'formTitle', type: 'text', label: 'Enquiry form title', placeholder: 'Talk to a {service} specialist' },
      { name: 'formIntro', type: 'textarea', label: 'Enquiry form intro' },
      { name: 'notifyEmails', type: 'list', label: 'Email enquiries for this service to', noTranslate: true,
        help: 'One address per line — the practice team. Each enquiry from this page is emailed to them. Empty = the “Service enquiries” recipients in Email settings. Never shown on the website.' }
    ]
  },
  campaigns: {
    label: 'Campaigns', singular: 'Campaign', group: 'Marketing', content: true, idField: 'id', titleField: 'name', subtitleField: 'status', dateField: 'startDate',
    help: 'Marketing campaigns. Tie landing pages to a campaign to see its views, clicks, CTR, downloads and leads under Marketing → Campaign analytics.',
    fields: [
      { name: 'id', type: 'slug', label: 'Campaign ID', required: true, help: 'Short code, also the default utm_campaign value (e.g. wms-q1-2027).' },
      { name: 'name', type: 'text', label: 'Campaign name', required: true },
      { name: 'status', type: 'select', label: 'Status', options: [['planned', 'Planned'], ['active', 'Active'], ['paused', 'Paused'], ['ended', 'Ended']] },
      { name: 'channel', type: 'select', label: 'Main channel', options: [['linkedin', 'LinkedIn'], ['google-ads', 'Google Ads'], ['email', 'Email'], ['event', 'Event'], ['partner', 'Partner'], ['organic', 'Organic / social'], ['other', 'Other']] },
      { name: 'startDate', type: 'date', label: 'Start date' },
      { name: 'endDate', type: 'date', label: 'End date' },
      { name: 'utmSource', type: 'text', label: 'utm_source', noTranslate: true, placeholder: 'linkedin', help: 'Used to build the tracking links for this campaign’s landing pages.' },
      { name: 'utmMedium', type: 'text', label: 'utm_medium', noTranslate: true, placeholder: 'paid-social' },
      { name: 'utmCampaign', type: 'text', label: 'utm_campaign', noTranslate: true, help: 'Empty = the campaign ID.' },
      { name: 'budget', type: 'number', label: 'Budget', help: 'Optional, for cost per lead.' },
      { name: 'currency', type: 'text', label: 'Currency', noTranslate: true, placeholder: 'USD' },
      { name: 'goalLeads', type: 'number', label: 'Lead target' },
      { name: 'owner', type: 'text', label: 'Owner', noTranslate: true },
      { name: 'notes', type: 'textarea', label: 'Notes', noTranslate: true }
    ]
  },
  landingPages: {
    label: 'Landing pages', singular: 'Landing page', group: 'Marketing', content: true, idField: 'id', titleField: 'name', subtitleField: 'campaign',
    help: 'Campaign landing pages at /solutions/{slug}: no main menu, one goal, one form, not linked from the site menus. A page can only be visited once it is published and switched to Active (and within its live dates). Empty fields fall back to the linked service’s content.',
    fields: [
      { name: 'id', type: 'slug', label: 'URL slug', required: true, help: 'The address is /solutions/{slug}. Use the words people search for, joined by hyphens (e.g. warehouse-management-system). Changing it later breaks links already in ads and emails.' },
      { name: 'name', type: 'text', label: 'Internal name', required: true, noTranslate: true },
      { name: 'active', type: 'boolean', label: 'Active — the page can be visited', help: 'Off = visitors see “page not available” (CMS users can still preview it).' },
      { name: 'liveFrom', type: 'date', label: 'Live from (optional)' },
      { name: 'liveUntil', type: 'date', label: 'Live until (optional)', help: 'After this date the page stops being available automatically.' },
      { name: 'campaign', type: 'ref', to: 'campaigns', label: 'Campaign' },
      { name: 'service', type: 'ref', to: 'capabilities', label: 'Service', help: 'Fills the benefits, figures, platforms and FAQ when those fields are empty, and routes leads to the service’s practice team.' },
      { name: 'offer', type: 'select', label: 'Offer (conversion goal)', options: [['consultation', 'Free consultation / strategy call'], ['download', 'Download a white paper or report'], ['assessment', 'Assessment / workshop']] },
      { name: 'insight', type: 'ref', to: 'insights', label: 'White paper or report to download', showIf: ['offer', 'download'] },
      { name: 'region', type: 'ref', to: 'regions', label: 'Region for tracking links', help: 'Empty = United States (us-en).' },
      { name: 'eyebrow', type: 'text', label: 'Eyebrow' },
      { name: 'headline', type: 'text', label: 'Headline', help: 'Empty = the service headline.' },
      { name: 'subheadline', type: 'textarea', label: 'Sub-headline', help: 'Empty = the service summary.' },
      { name: 'img', type: 'image', label: 'Hero image', help: 'Empty = the service / pillar image.' },
      { name: 'bullets', type: 'list', label: 'Hero checklist (3 points)', help: 'Empty = the first three offerings of the service.' },
      { name: 'benefitsTitle', type: 'text', label: 'Benefits heading', placeholder: 'What you get' },
      { name: 'benefits', type: 'repeater', label: 'Benefits', fields: [{ name: 'title', type: 'text', label: 'Title' }, { name: 'desc', type: 'textarea', label: 'Description' }] },
      { name: 'stats', type: 'repeater', label: 'Proof figures', fields: [{ name: 'value', type: 'text', label: 'Value', noTranslate: true }, { name: 'label', type: 'text', label: 'Label' }] },
      { name: 'quote', type: 'textarea', label: 'Client quote' },
      { name: 'quoteBy', type: 'text', label: 'Quote by (name, role, company)' },
      { name: 'faq', type: 'repeater', label: 'FAQ', fields: [{ name: 'q', type: 'text', label: 'Question' }, { name: 'a', type: 'textarea', label: 'Answer' }] },
      { name: 'formTitle', type: 'text', label: 'Form title' },
      { name: 'formIntro', type: 'textarea', label: 'Form intro' },
      { name: 'ctaLabel', type: 'text', label: 'Button label', placeholder: 'Book my free consultation' },
      { name: 'thankYou', type: 'textarea', label: 'Thank-you message' },
      { name: 'notifyEmails', type: 'list', label: 'Email leads from this page to', noTranslate: true, help: 'One address per line. Empty = the service’s practice team, else Email settings. Never shown on the website.' },
      { name: 'seoTitle', type: 'text', label: 'SEO title', help: 'Shown in search results and browser tabs, ideally 50–60 characters. Empty = the headline.' },
      { name: 'seoDescription', type: 'textarea', label: 'SEO description', help: 'Shown under the title in search results, ideally 140–160 characters. Empty = the sub-headline.' },
      { name: 'ogImage', type: 'image', label: 'Social sharing image', help: 'Image for LinkedIn and other link previews (1200 × 630). Empty = the hero image.' },
      { name: 'noindex', type: 'boolean', label: 'Hide from search engines', help: 'Turn on for paid-only or test pages. Off = the page is in the sitemap and can appear in Google.' }
    ]
  },
  industries: {
    label: 'Industries', singular: 'Industry', group: 'Site', idField: 'id', titleField: 'name',
    fields: [
      { name: 'id', type: 'slug', label: 'URL slug', required: true },
      { name: 'name', type: 'text', label: 'Name', required: true },
      { name: 'blurb', type: 'textarea', label: 'Blurb' },
      { name: 'tagline', type: 'text', label: 'Tagline' },
      { name: 'img', type: 'image', label: 'Image' },
      { name: 'headline', type: 'text', label: 'Overview headline' },
      { name: 'overview', type: 'markdown', label: 'Overview', help: 'Full page copy shown on the industry page.' },
      { name: 'caps', type: 'refs', to: 'capabilities', label: 'Related capabilities' }
    ]
  },
  insights: {
    label: 'Insights', singular: 'Insight', group: 'Content', content: true, idField: 'id', titleField: 'title', subtitleField: 'type', dateField: 'date',
    help: 'Case studies, white papers, reports, articles and webinars.',
    fields: [
      { name: 'id', type: 'slug', label: 'URL slug', required: true },
      { name: 'type', type: 'select', options: INSIGHT_TYPES, label: 'Type', required: true },
      { name: 'title', type: 'text', label: 'Title', required: true },
      { name: 'summary', type: 'textarea', label: 'Summary', required: true },
      { name: 'date', type: 'date', label: 'Publish date', required: true },
      { name: 'img', type: 'image', label: 'Cover image' },
      { name: 'pillar', type: 'ref', to: 'pillars', label: 'Practice (pillar)' },
      { name: 'industry', type: 'ref', to: 'industries', label: 'Industry' },
      { name: 'caps', type: 'refs', to: 'capabilities', label: 'Related capabilities' },
      { name: 'client', type: 'text', label: 'Client name', showIf: ['type', 'case-study'] },
      { name: 'metrics', type: 'repeater', label: 'Headline metrics', showIf: ['type', 'case-study'], fields: [
        { name: 'value', type: 'text', label: 'Value' }, { name: 'label', type: 'text', label: 'Label' }] },
      { name: 'challenge', type: 'textarea', label: 'Challenge', showIf: ['type', 'case-study'] },
      { name: 'solution', type: 'textarea', label: 'Solution', showIf: ['type', 'case-study'] },
      { name: 'results', type: 'textarea', label: 'Results', showIf: ['type', 'case-study'] },
      { name: 'pages', type: 'number', label: 'Pages (PDF)', showIf: ['type', ['white-paper', 'report']] },
      { name: 'inside', type: 'list', label: 'What’s inside', showIf: ['type', ['white-paper', 'report']] },
      { name: 'pdf', type: 'file', label: 'Download file (PDF)', showIf: ['type', ['white-paper', 'report']], help: 'Optional. Leave empty and the PDF is generated automatically from this page’s content with the Delaplex template (use “PDF ↗” to preview). Visitors who fill in the download form receive it by email as an attachment.' },
      { name: 'read', type: 'number', label: 'Reading / viewing time (min)', showIf: ['type', ['article', 'news', 'webinar']] },
      { name: 'video', type: 'url', label: 'Video URL (YouTube/Vimeo embed or MP4)', showIf: ['type', 'webinar'] },
      { name: 'quote', type: 'textarea', label: 'Pull quote / client testimonial', showIf: ['type', ['article', 'news', 'webinar', 'case-study']] },
      { name: 'quoteBy', type: 'text', label: 'Quote attribution', showIf: ['type', ['article', 'news', 'webinar', 'case-study']] },
      { name: 'platforms', type: 'list', label: 'Technologies', showIf: ['type', 'case-study'], noTranslate: true },
      { name: 'body', type: 'markdown', label: 'Full text',
        help: 'Paragraphs separated by a blank line. “## ” heading, “### ” sub-heading, “> ” quote, “- ” bullet, [text](link), ![alt](image-url).' },
      { name: 'assessment', type: 'boolean', label: 'Run the AI readiness assessment on this page', showIf: ['type', ['white-paper', 'report', 'article']], help: 'Shows the self-assessment after the content. Visitors who complete it get their readiness report and this document together.' },
      { name: 'source', type: 'url', label: 'Source page', noTranslate: true, help: 'Where this content was published originally (e.g. delaplex.com). Not shown on the site.' },
      { name: 'sample', type: 'boolean', label: 'Flag as sample content', help: 'Shows a yellow “sample content” note on the page.' }
    ]
  },
  events: {
    label: 'Events', singular: 'Event', group: 'Content', content: true, idField: 'id', titleField: 'title', subtitleField: 'date', dateField: 'startDate',
    help: 'Each event has its own page (/events/{slug}) and appears in the home-page event banner and on /events. Switch on meeting requests to let visitors ask to meet the team; requests arrive under Library → Event requests and by email to the people listed here.',
    fields: [
      { name: 'id', type: 'slug', label: 'Slug', required: true },
      { name: 'title', type: 'text', label: 'Title', required: true },
      { name: 'sub', type: 'textarea', label: 'Summary', help: 'One or two sentences for the banner and event list.' },
      { name: 'startDate', type: 'date', label: 'Start date', help: 'Used to sort events and to move them to “past events” automatically.' },
      { name: 'endDate', type: 'date', label: 'End date' },
      { name: 'date', type: 'text', label: 'Date label', placeholder: 'Mar 16 – 19, 2026' },
      { name: 'loc', type: 'text', label: 'City / country' },
      { name: 'venue', type: 'text', label: 'Venue / booth', placeholder: 'Venetian Expo · Booth 1234' },
      { name: 'img', type: 'image', label: 'Image' },
      { name: 'body', type: 'markdown', label: 'About the event', help: 'What Delaplex is presenting, who will be there, sessions…' },
      { name: 'url', type: 'url', label: 'Official event website', noTranslate: true },
      { name: 'cta', type: 'text', label: 'Banner button label', placeholder: 'Request a meeting' },
      { name: 'to', type: 'text', label: 'Banner button link (optional)', noTranslate: true, help: 'Leave empty to open the event page.' },
      { name: 'meetings', type: 'boolean', label: 'Take meeting requests on the event page' },
      { name: 'meetingTitle', type: 'text', label: 'Meeting form title', showIf: ['meetings', true], placeholder: 'Meet the Delaplex team' },
      { name: 'meetingIntro', type: 'textarea', label: 'Meeting form intro', showIf: ['meetings', true] },
      { name: 'days', type: 'list', label: 'Days visitors can choose', showIf: ['meetings', true], help: 'e.g. “Mon, Mar 16”. Leave empty to hide the field.' },
      { name: 'times', type: 'list', label: 'Time slots visitors can choose', showIf: ['meetings', true], help: 'e.g. “Morning (9–12)”, “10:00–10:30”. Leave empty to hide the field.' },
      { name: 'topics', type: 'list', label: 'Meeting topics', showIf: ['meetings', true] },
      { name: 'notifyEmails', type: 'list', label: 'Email meeting requests to', showIf: ['meetings', true], noTranslate: true,
        help: 'One address per line — the event team. Each request is emailed to them. Empty = the “Event requests” recipients in Email settings. Never shown on the website.' },
      { name: 'sendConfirmation', type: 'boolean', label: 'Send the requester a confirmation email', showIf: ['meetings', true] },
      { name: 'confirmation', type: 'textarea', label: 'Confirmation message', showIf: ['meetings', true], help: 'Shown after the form is sent and included in the confirmation email.' }
    ]
  },
  jobs: {
    label: 'Job openings', singular: 'Job', group: 'Content', idField: 'id', titleField: 'title', subtitleField: 'location',
    fields: [
      { name: 'id', type: 'slug', label: 'Slug', required: true },
      { name: 'title', type: 'text', label: 'Role title', required: true },
      { name: 'team', type: 'text', label: 'Team / practice' },
      { name: 'location', type: 'text', label: 'Location' },
      { name: 'url', type: 'url', label: 'Apply link (ATS)', help: 'Leave empty to send applicants to the contact form.' },
      { name: 'description', type: 'markdown', label: 'Description' }
    ]
  },
  offices: {
    label: 'Offices', singular: 'Office', group: 'Company', idField: 'id', titleField: 'city', subtitleField: 'role',
    fields: [
      { name: 'id', type: 'slug', label: 'Code', required: true },
      { name: 'city', type: 'text', label: 'City', required: true, noTranslate: true },
      { name: 'country', type: 'text', label: 'Country' },
      { name: 'role', type: 'text', label: 'Role', help: 'e.g. “World Headquarters” or “Development Center · Registered Office”.' },
      { name: 'lines', type: 'list', label: 'Address lines', noTranslate: true },
      { name: 'phone', type: 'text', label: 'Phone', noTranslate: true },
      { name: 'email', type: 'text', label: 'Email', noTranslate: true },
      { name: 'entity', type: 'text', label: 'Legal entity', noTranslate: true, help: 'Company that operates from this office, e.g. “Delaplex, Inc.” or “Delaplex Limited”. Shown on legal pages.' },
      { name: 'entityId', type: 'text', label: 'Company registration', noTranslate: true, placeholder: 'CIN L72900MH2004PLC144498' },
      { name: 'privacyEmail', type: 'text', label: 'Privacy / legal contact email', noTranslate: true }
    ]
  },
  partners: {
    label: 'Partners', singular: 'Partner', group: 'Company', idField: 'id', titleField: 'name', subtitleField: 'category',
    help: 'Each partner has a landing page at /partners/{slug}, reached by clicking its logo.',
    fields: [
      { name: 'id', type: 'slug', label: 'URL slug', required: true },
      { name: 'name', type: 'text', label: 'Name', required: true, noTranslate: true },
      { name: 'category', type: 'select', label: 'Partnership type', options: [['product', 'Product partner'], ['service', 'Service partner'], ['cloud', 'Cloud partner']] },
      { name: 'logo', type: 'image', label: 'Logo', help: 'Transparent PNG or SVG works best. Shown in greyscale, in colour on roll-over. Without a logo the name is shown.' },
      { name: 'url', type: 'url', label: 'Partner website' },
      { name: 'tagline', type: 'text', label: 'Tagline' },
      { name: 'intro', type: 'markdown', label: 'Partnership overview' },
      { name: 'img', type: 'image', label: 'Hero image' },
      { name: 'highlights', type: 'repeater', label: 'Highlights (figures)', fields: [
        { name: 'value', type: 'text', label: 'Value' }, { name: 'label', type: 'text', label: 'Label' }] },
      { name: 'journey', type: 'repeater', label: 'Partner journey', help: 'The steps a client goes through with Delaplex on this platform.', fields: [
        { name: 'title', type: 'text', label: 'Step' }, { name: 'desc', type: 'textarea', label: 'Description' }] },
      { name: 'caps', type: 'refs', to: 'capabilities', label: 'Related capabilities' },
      { name: 'stories', type: 'refs', to: 'insights', label: 'Success stories', help: 'Case studies. Leave empty to show case studies from the related capabilities automatically.' },
      { name: 'marketplace', type: 'repeater', label: 'Marketplace offerings', help: 'Packaged services, accelerators or marketplace listings.', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'tag', type: 'text', label: 'Tag (e.g. Accelerator, Assessment)' },
        { name: 'desc', type: 'textarea', label: 'Description' }, { name: 'to', type: 'text', label: 'Link (/services/… or https://…)', noTranslate: true }, { name: 'cta', type: 'text', label: 'Button label' }] },
      { name: 'resources', type: 'refs', to: 'insights', label: 'Resources & white papers', help: 'Leave empty to show related white papers, reports and articles automatically.' },
      { name: 'overview', type: 'markdown', label: 'Partnership solutions', help: 'Longer copy: solutions and benefits on this platform.' },
      { name: 'why', type: 'repeater', label: 'Why Delaplex', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'desc', type: 'textarea', label: 'Description' }] },
      { name: 'faq', type: 'repeater', label: 'FAQ', fields: [
        { name: 'q', type: 'text', label: 'Question' }, { name: 'a', type: 'textarea', label: 'Answer' }] }
    ]
  },
  awards: {
    label: 'Awards & recognition', singular: 'Award', group: 'Content', content: true, idField: 'id', titleField: 'title', subtitleField: 'year', dateField: 'date',
    help: 'Shown on /awards. Add the source link (press release, LinkedIn post, awarding body) so visitors can verify it.',
    fields: [
      { name: 'id', type: 'slug', label: 'URL slug', required: true },
      { name: 'title', type: 'text', label: 'Award / recognition', required: true },
      { name: 'awarder', type: 'text', label: 'Awarded by', required: true },
      { name: 'year', type: 'text', label: 'Year', placeholder: '2025', noTranslate: true },
      { name: 'date', type: 'date', label: 'Date (for ordering)' },
      { name: 'category', type: 'select', label: 'Category', options: AWARD_CATEGORIES, required: true },
      { name: 'recipient', type: 'text', label: 'Recipient (if a person)', noTranslate: true },
      { name: 'summary', type: 'textarea', label: 'Summary' },
      { name: 'img', type: 'image', label: 'Image / badge' },
      { name: 'url', type: 'url', label: 'Source link' },
      { name: 'featured', type: 'boolean', label: 'Feature at the top of the page' }
    ]
  },
  investorDocs: {
    label: 'Investor documents', singular: 'Document', group: 'Investors', idField: 'id', titleField: 'title', subtitleField: 'section', dateField: 'date',
    help: 'Regulatory filings and reports on /investors (Administrator only). Upload the PDF or link to the exchange/delaplex.in copy.',
    fields: [
      { name: 'id', type: 'slug', label: 'Slug', required: true },
      { name: 'section', type: 'select', label: 'Section', options: IR_SECTIONS, required: true },
      { name: 'title', type: 'text', label: 'Title', required: true },
      { name: 'period', type: 'text', label: 'Financial year / period', placeholder: 'FY 2025–26', noTranslate: true },
      { name: 'date', type: 'date', label: 'Date' },
      { name: 'file', type: 'file', label: 'PDF (upload)' },
      { name: 'url', type: 'url', label: 'or external link', help: 'Used when no PDF is uploaded.' }
    ]
  },
  leaders: {
    label: 'People & leadership', singular: 'Person', group: 'Investors', idField: 'id', titleField: 'name', subtitleField: 'group',
    fields: [
      { name: 'id', type: 'slug', label: 'Slug', required: true },
      { name: 'name', type: 'text', label: 'Name', required: true, noTranslate: true },
      { name: 'group', type: 'select', label: 'Group', options: [['board', 'Board of directors'], ['kmp', 'Key managerial personnel'], ['team-india', 'Leadership team — India'], ['team-uk', 'Leadership team — UK'], ['team-uk-blueberry', 'UK — Blueberry Systems (shown in UK leadership)'], ['team-uk-bisham', 'UK — Bisham Consulting leadership'], ['team-us', 'Leadership team — US'], ['team-sg', 'APJ & ANZ: Singapore (shown first)'], ['team-jp', 'APJ & ANZ: Japan']], required: true,
        help: 'Board and key managerial personnel appear on Investor relations; leadership teams appear on About us.' },
      { name: 'designation', type: 'text', label: 'Designation' },
      { name: 'qualifications', type: 'text', label: 'Qualifications', noTranslate: true },
      { name: 'bio', type: 'textarea', label: 'Short bio' },
      { name: 'photo', type: 'image', label: 'Photo' },
      { name: 'linkedin', type: 'url', label: 'LinkedIn' }
    ]
  },
  legal: {
    label: 'Legal pages', singular: 'Legal page', group: 'Site', idField: 'id', titleField: 'title', subtitleField: 'updated',
    help: 'Privacy policy, cookie policy, terms, accessibility statement and image credits at /legal/{document}. A document can have regional versions: add another entry for the same document and pick its regions — visitors in those regions see it, everyone else sees the version without regions. Footer links appear only for published documents. Only change these with your legal team.',
    fields: [
      { name: 'id', type: 'slug', label: 'Slug', required: true },
      { name: 'doc', type: 'select', label: 'Document', options: [['privacy', 'Privacy policy'], ['cookies', 'Cookie policy'], ['terms', 'Terms of use'], ['accessibility', 'Accessibility statement'], ['image-credits', 'Image credits & copyright']], required: true },
      { name: 'regions', type: 'refs', to: 'regions', label: 'Regions (regional version)', help: 'Leave empty for the default version shown everywhere else.' },
      { name: 'title', type: 'text', label: 'Title', required: true },
      { name: 'updated', type: 'text', label: 'Last updated', placeholder: 'February 28, 2023' },
      { name: 'body', type: 'markdown', label: 'Text' }
    ]
  },
  regions: {
    label: 'Regions & languages', singular: 'Region', group: 'Company', idField: 'code', titleField: 'label', subtitleField: 'code',
    help: 'Locales offered in the region selector. URL pattern /{country}-{lang}/…',
    fields: [
      { name: 'code', type: 'slug', label: 'Locale code', required: true, placeholder: 'us-en', pattern: '^[a-z]{2,6}-[a-z]{2}$' },
      { name: 'group', type: 'select', label: 'Group', options: [['Global', 'Global'], ['Americas', 'Americas'], ['Europe', 'Europe'], ['Asia Pacific', 'Asia Pacific'], ['Middle East & Africa', 'Middle East & Africa']] },
      { name: 'label', type: 'text', label: 'Country label', required: true, noTranslate: true },
      { name: 'lang', type: 'select', label: 'Language', options: LANGS, required: true },
      { name: 'langName', type: 'text', label: 'Language name (as shown)', noTranslate: true },
      { name: 'office', type: 'ref', to: 'offices', label: 'Office shown in footer' },
      { name: 'extraOffices', type: 'refs', to: 'offices', label: 'Other offices highlighted on the contact page', help: 'Highlighted with the footer office in the global locations list on the contact page, e.g. the UK & Europe operational office for UK visitors. The footer shows only the footer office.' },
      { name: 'legalOffice', type: 'ref', to: 'offices', label: 'Legal entity for this region', help: 'The office whose company details appear on the legal pages (privacy, cookies, terms) for visitors in this region. Empty = the footer office.' }
    ]
  }
};

export const singletons = {
  settings: {
    label: 'Site settings', group: 'Site',
    fields: [
      { name: 'siteTitle', type: 'text', label: 'Browser title' },
      { name: 'metaDescription', type: 'textarea', label: 'Meta description' },
      { name: 'defaultLocale', type: 'ref', to: 'regions', label: 'Default region' },
      { name: 'images', type: 'group', label: 'Shared images', fields: [
        { name: 'hero', type: 'image', label: 'Home hero' },
        { name: 'ai', type: 'image', label: 'AI / Services hero' },
        { name: 'team', type: 'image', label: 'Team / About hero' }] },
      { name: 'footer', type: 'group', label: 'Footer', fields: [
        { name: 'certs', type: 'list', label: 'Certification badges', noTranslate: true },
        { name: 'copyright', type: 'text', label: 'Copyright line', help: '{year} becomes the current year and {company} the company of the visitor’s regional legal office (Delaplex Limited for India, Delaplex, Inc. elsewhere — set under Offices). “Delaplex, Inc.” in this text is swapped the same way.' },
        { name: 'trademark', type: 'textarea', label: 'Trademark notice' },
        { name: 'legalLinks', type: 'repeater', label: 'Legal links', fields: linkFields },
        { name: 'socialLinks', type: 'repeater', label: 'Social links', fields: linkFields }] },
      { name: 'notifyEmail', type: 'text', noTranslate: true, label: 'Lead notification email (shown in admin)', help: 'For reference; forward leads from the Leads screen or connect SMTP in a later phase.' }
    ]
  },
  home: {
    label: 'Home page', group: 'Pages', content: true,
    fields: [
      { name: 'slides', type: 'repeater', label: 'Banner slides', help: 'The rotating banner at the top of the home page (like delaplex.com). Banner images work best at 1500×560 with the subject on the right.', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Headline' },
        { name: 'highlight', type: 'text', label: 'Highlighted words', help: 'Part of the headline shown in cyan (must match exactly).' },
        { name: 'lede', type: 'textarea', label: 'Text' }, { name: 'img', type: 'image', label: 'Banner image' },
        { name: 'ctaLabel', type: 'text', label: 'Primary button' }, { name: 'ctaTo', type: 'text', label: 'Primary link', noTranslate: true },
        { name: 'cta2Label', type: 'text', label: 'Second button' }, { name: 'cta2To', type: 'text', label: 'Second link', noTranslate: true }] },
      { name: 'stats', type: 'repeater', label: 'Hero counters', help: 'Labels come from Translations (stat_years, …) unless you type one here.', fields: [
        { name: 'value', type: 'number', label: 'Number' }, { name: 'suffix', type: 'text', label: 'Suffix (+, %)', noTranslate: true },
        { name: 'labelKey', type: 'text', label: 'Translation key', noTranslate: true }, { name: 'label', type: 'text', label: 'Label override' }] },
      { name: 'areas', type: 'repeater', label: 'Transformational areas (three cards under the banner)', help: 'Each card links to its service pillar (or the link set below) and lists the pillar’s first five services (or the services chosen below).', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'pillar', type: 'ref', to: 'pillars', label: 'Service pillar' },
        { name: 'text', type: 'textarea', label: 'Text' }, { name: 'img', type: 'image', label: 'Image', help: 'Empty = the pillar image.' },
        { name: 'link', type: 'text', label: 'Card link (optional)', noTranslate: true, placeholder: '/services/supply-chain/warehouse-management', help: 'Page the card opens, as a site path. Empty = the service pillar page.' },
        { name: 'caps', type: 'refs', to: 'capabilities', label: 'Services listed on the card (optional)', help: 'Empty = the first five services of the pillar.' }] },
      { name: 'areasTitle', type: 'text', label: 'Areas section headline' },
      { name: 'areasLede', type: 'textarea', label: 'Areas section intro' },
      { name: 'foundation', type: 'group', label: 'Foundation strip (under the three areas)', fields: [
        { name: 'pillar', type: 'ref', to: 'pillars', label: 'Service pillar' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'text', type: 'textarea', label: 'Text' }] },
      { name: 'together', type: 'group', label: '“Stronger together” section', fields: [
        { name: 'hidden', type: 'boolean', label: 'Hide this section on the home page', help: 'The text is kept; untick to show the section again.' },
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Headline' }, { name: 'lede', type: 'textarea', label: 'Intro' },
        { name: 'items', type: 'repeater', label: 'Combinations', fields: [
          { name: 'title', type: 'text', label: 'Title (e.g. Workforce + Digital Engineering)' }, { name: 'areas', type: 'list', label: 'Areas involved (workforce, warehouse, digital)', noTranslate: true },
          { name: 'text', type: 'textarea', label: 'Text' }] }] },
      { name: 'whyTitle', type: 'text', label: '“Why Delaplex” headline' },
      { name: 'whyLede', type: 'textarea', label: '“Why Delaplex” intro' },
      { name: 'outcomes', type: 'group', label: 'Outcomes strip', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Headline' },
        { name: 'items', type: 'repeater', label: 'Outcomes', fields: [{ name: 'label', type: 'text', label: 'Outcome' }, { name: 'text', type: 'text', label: 'Short description' }] }] },
      { name: 'challenge', type: 'group', label: 'Closing challenge', fields: [
        { name: 'title', type: 'textarea', label: 'Headline' }, { name: 'text', type: 'textarea', label: 'Text' },
        { name: 'ctaLabel', type: 'text', label: 'Button' }, { name: 'ctaTo', type: 'text', label: 'Button link', noTranslate: true },
        { name: 'cta2Label', type: 'text', label: 'Second button' }, { name: 'cta2To', type: 'text', label: 'Second button link', noTranslate: true }] },
      { name: 'featuredCase', type: 'ref', to: 'insights', label: 'Featured case study' },
      { name: 'why', type: 'repeater', label: '“Why Delaplex” tiles', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'body', type: 'textarea', label: 'Text' }] },
      { name: 'testimonials', type: 'repeater', label: 'Client testimonials', fields: [
        { name: 'quote', type: 'textarea', label: 'Quote' }, { name: 'name', type: 'text', label: 'Name', noTranslate: true },
        { name: 'role', type: 'text', label: 'Role' }, { name: 'company', type: 'text', label: 'Company', noTranslate: true }] }
    ]
  },
  pages: {
    label: 'Page headers', group: 'Pages', content: true,
    help: 'Headline copy for the inner pages.',
    fields: [
      { ...hero(), name: 'services', label: 'Services' },
      { ...hero([{ name: 'typeImages', type: 'group', label: 'Hero image per filter', help: 'Used when the Insights page is filtered to one type; falls back to the hero image above.', fields: [
        { name: 'caseStudy', type: 'image', label: 'Case studies' }, { name: 'whitePaper', type: 'image', label: 'White papers' }, { name: 'report', type: 'image', label: 'Reports' },
        { name: 'article', type: 'image', label: 'Articles' }, { name: 'news', type: 'image', label: 'News & events' }, { name: 'webinar', type: 'image', label: 'Webinars' }] }]), name: 'insights', label: 'Insights' },
      { ...hero(), name: 'industries', label: 'Industries' },
      { ...hero([{ name: 'introTitle', type: 'text', label: 'Intro title' }, { name: 'intro', type: 'markdown', label: 'Intro text' },
        { name: 'values', type: 'repeater', label: 'Why work here', fields: [{ name: 'title', type: 'text', label: 'Title' }, { name: 'desc', type: 'textarea', label: 'Text' }] },
        { name: 'rolesLede', type: 'text', label: 'Open roles intro' }, { name: 'atsUrl', type: 'url', label: 'Job board embed URL (PyjamaHR)', noTranslate: true, help: 'When set, the Careers page shows the live PyjamaHR job board instead of the Job openings list.' }, { name: 'atsHeight', type: 'number', label: 'Job board height (px)', help: 'Default 1100.' }]), name: 'careers', label: 'Careers' }
    ]
  },
  about: {
    label: 'About page', group: 'Pages', content: true,
    fields: [
      hero(),
      { name: 'story', type: 'group', label: 'Our story', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'body', type: 'markdown', label: 'Text' }] },
      { name: 'coe', type: 'group', label: 'Centers of Excellence', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'lede', type: 'textarea', label: 'Intro' },
        { name: 'items', type: 'list', label: 'Centers' }] },
      { name: 'stats', type: 'repeater', label: 'Key figures', fields: [
        { name: 'value', type: 'text', label: 'Figure' }, { name: 'label', type: 'text', label: 'Label' }] },
      { name: 'statsNote', type: 'text', label: 'Figures footnote' },
      { name: 'security', type: 'group', label: 'Information security', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'lede', type: 'textarea', label: 'Intro' },
        { name: 'items', type: 'repeater', label: 'Certifications', fields: [
          { name: 'title', type: 'text', label: 'Title' }, { name: 'desc', type: 'text', label: 'Description' }] }] },
      { name: 'leadership', type: 'group', label: 'Leadership section', help: 'People come from Investors → People & leadership (leadership team groups). Visitors from the US, Canada and Mexico see the US team first; everyone else sees India, UK, US. Singapore and Japan presence follow. Unpublished (draft) people are not shown.', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'lede', type: 'textarea', label: 'Intro' },
        { name: 'naIndia', type: 'refs', to: 'leaders', label: 'India leaders shown to North American visitors', help: 'US, Canada and Mexico visitors see only these people, in this order, under India leadership. Leave empty to use the number below.' }, { name: 'naIndiaLimit', type: 'number', label: 'India leaders shown to North American visitors (number)', help: 'Used when no people are chosen above. First row only (default 6). A “Show all” button reveals the rest. 0 = show everyone.' }] },
      { name: 'partners', type: 'group', label: 'Partners section', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'lede', type: 'textarea', label: 'Intro' }] },
      { name: 'cta', type: 'group', label: 'Closing banner', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'sub', type: 'textarea', label: 'Text' }] }
    ]
  },
  contact: {
    label: 'Contact page', group: 'Pages', content: true,
    fields: [
      hero(),
      { name: 'steps', type: 'repeater', label: 'Steps', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'desc', type: 'textarea', label: 'Description' }] },
      { name: 'formTitle', type: 'text', label: 'Form heading' },
      { name: 'contacts', type: 'repeater', label: 'Contact details by country',
        help: 'Shown on the contact page for the visitor’s region. Region codes such as in-en, uk-en or us-en (several separated by commas); leave empty for the details every other region sees. Phone is optional.',
        fields: [
          { name: 'regions', type: 'text', label: 'Region codes', noTranslate: true }, { name: 'label', type: 'text', label: 'Category (e.g. Sales)' },
          { name: 'email', type: 'text', label: 'Email', noTranslate: true }, { name: 'phone', type: 'text', label: 'Phone', noTranslate: true }] },
      { name: 'lines', type: 'repeater', label: 'Direct lines (PDF back page)', help: 'Printed on the back page of every downloadable PDF.', fields: [
        { name: 'label', type: 'text', label: 'Label' }, { name: 'value', type: 'text', label: 'Number / text', noTranslate: true }] },
      { name: 'locations', type: 'group', label: 'Locations section', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Title' }, { name: 'lede', type: 'text', label: 'Intro' }] }
    ]
  },
  ai: {
    label: 'AI readiness check', group: 'Pages', content: true,
    help: 'The self-assessment at /ai-readiness (linked from the AI Readiness Index report). Scores are the average of the dimension sliders (1–5).',
    fields: [
      { ...hero(), help: 'Top of the page.' },
      { name: 'stats', type: 'repeater', label: 'Headline figures', fields: [
        { name: 'value', type: 'text', label: 'Figure', noTranslate: true }, { name: 'label', type: 'text', label: 'Label' }] },
      { name: 'statsNote', type: 'text', label: 'Figures source note' },
      { name: 'intro', type: 'group', label: 'Assessment intro', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'lede', type: 'textarea', label: 'Instructions' }] },
      { name: 'dimensions', type: 'repeater', label: 'Dimensions (sliders)', help: 'Each dimension is one 1–5 slider. The key must stay the same once people have taken the assessment.', fields: [
        { name: 'key', type: 'text', label: 'Key', noTranslate: true }, { name: 'label', type: 'text', label: 'Dimension' }, { name: 'question', type: 'textarea', label: 'Question' },
        { name: 'low', type: 'text', label: 'Label at 1' }, { name: 'high', type: 'text', label: 'Label at 5' },
        { name: 'adviceLow', type: 'textarea', label: 'Advice when below 2.5' }, { name: 'adviceMid', type: 'textarea', label: 'Advice from 2.5 to 3.9' }, { name: 'adviceHigh', type: 'textarea', label: 'Advice from 4' }] },
      { name: 'levels', type: 'repeater', label: 'Maturity levels', help: 'Applied in order of “up to”: the first level whose limit is not exceeded.', fields: [
        { name: 'name', type: 'text', label: 'Level name' }, { name: 'upTo', type: 'number', label: 'Up to score (1–5)' },
        { name: 'summary', type: 'textarea', label: 'Recommendation' }, { name: 'delaplex', type: 'textarea', label: 'How Delaplex helps' },
        { name: 'roadmap90', type: 'textarea', label: 'Roadmap: next 90 days' }, { name: 'roadmap6', type: 'textarea', label: 'Roadmap: 3–6 months' }, { name: 'roadmap12', type: 'textarea', label: 'Roadmap: 6–12 months' }] },
      { name: 'cta', type: 'group', label: 'Call to action', fields: [
        { name: 'title', type: 'text', label: 'Title' }, { name: 'text', type: 'textarea', label: 'Text' }] },
      { name: 'report', type: 'ref', to: 'insights', label: 'Related report', help: 'Its page links to this assessment.' },
      { name: 'whitepaper', type: 'ref', to: 'insights', label: 'Related white paper' }
    ]
  },
  investors: {
    label: 'Investor relations page', group: 'Investors',
    fields: [
      { name: 'hero', type: 'group', label: 'Page hero', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Headline' }, { name: 'lede', type: 'textarea', label: 'Intro paragraph' },
        { name: 'img', type: 'image', label: 'Hero image' }] },
      { name: 'disclaimer', type: 'group', label: 'Reports & filings — disclaimer', help: 'The documents stay collapsed until the visitor ticks the box and clicks the button. Have the notice reviewed by your company secretary / legal team.', fields: [
        { name: 'title', type: 'text', label: 'Heading' }, { name: 'text', type: 'textarea', label: 'Notice (blank line = new paragraph)' },
        { name: 'checkbox', type: 'text', label: 'Checkbox text' }, { name: 'button', type: 'text', label: 'Button' }] },
      { name: 'listing', type: 'repeater', label: 'Listing highlights', help: 'Shown as large figures (exchange, symbol, ISIN…).', fields: [
        { name: 'value', type: 'text', label: 'Value', noTranslate: true }, { name: 'label', type: 'text', label: 'Label' }] },
      { name: 'corporate', type: 'repeater', label: 'Corporate information', fields: [
        { name: 'label', type: 'text', label: 'Label' }, { name: 'value', type: 'text', label: 'Value', noTranslate: true }] },
      { name: 'grievance', type: 'group', label: 'Investor grievances', fields: [
        { name: 'name', type: 'text', label: 'Compliance officer', noTranslate: true }, { name: 'phone', type: 'text', label: 'Phone', noTranslate: true }, { name: 'email', type: 'text', label: 'Email', noTranslate: true }] },
      { name: 'rta', type: 'group', label: 'Registrar & share transfer agent', fields: [
        { name: 'name', type: 'text', label: 'Company', noTranslate: true }, { name: 'contact', type: 'text', label: 'Contact person', noTranslate: true },
        { name: 'email', type: 'text', label: 'Email', noTranslate: true }, { name: 'phone', type: 'text', label: 'Phone', noTranslate: true }] },
      { name: 'committees', type: 'repeater', label: 'Board committees', fields: [
        { name: 'name', type: 'text', label: 'Committee' },
        { name: 'members', type: 'list', label: 'Members (Name — role in committee)', noTranslate: true }] },
      { name: 'note', type: 'textarea', label: 'Disclaimer / note' }
    ]
  },
  navigation: {
    label: 'Navigation', group: 'Site', special: 'navigation',
    help: 'Top menu sections, the links inside each section, the utility bar and footer columns. Drag order = order on the site.',
    fields: [
      { name: 'highlight', type: 'group', label: 'Highlighted menu button', fields: [
        { name: 'enabled', type: 'boolean', label: 'Show in the header' },
        { name: 'label', type: 'text', label: 'Label' }, { name: 'sub', type: 'text', label: 'Teaser (tooltip and mobile menu)' },
        { name: 'to', type: 'text', label: 'Link', noTranslate: true },
        { name: 'icon', type: 'select', label: 'Icon', options: [['ai', 'AI sparkles — standard AI symbol in Delaplex colours'], ['gauge', 'Gauge (assessment)'], ['sparkles', 'Sparkles (outline)'], ['radar', 'Radar chart']] }] },
      { name: 'utility', type: 'repeater', label: 'Utility bar links (top right)', fields: [
        { name: 'label', type: 'text', label: 'Label' }, { name: 'to', type: 'text', label: 'Link', noTranslate: true }] },
      { name: 'menus', type: 'repeater', label: 'Main menu sections', fields: [
        { name: 'key', type: 'text', label: 'Section key (highlights when the URL starts with /{key})', noTranslate: true },
        { name: 'label', type: 'text', label: 'Menu label' },
        { name: 'kind', type: 'select', label: 'Type', options: [['services', 'Services mega menu (pillars & capabilities)'], ['list', 'Dropdown with links'], ['link', 'Single link (no dropdown)']] },
        { name: 'to', type: 'text', label: 'Section page / link', noTranslate: true },
        { name: 'intro', type: 'text', label: 'Dropdown heading' },
        { name: 'auto', type: 'select', label: 'Automatic links', options: [['', 'None'], ['industries', 'All industries'], ['pillars', 'All service pillars'], ['partners', 'All partners']] },
        { name: 'links', type: 'repeater', label: 'Links', fields: [
          { name: 'label', type: 'text', label: 'Label' }, { name: 'sub', type: 'text', label: 'Sub-label' }, { name: 'to', type: 'text', label: 'Link', noTranslate: true }] },
        { name: 'feature', type: 'select', label: 'Feature card', options: [['', 'None'], ['insight', 'An insight'], ['careers', 'Join us (careers)']] },
        { name: 'featureInsight', type: 'ref', to: 'insights', label: 'Featured insight' },
        { name: 'featureTitle', type: 'text', label: 'Feature title (careers card)' }] },
      { name: 'footer', type: 'repeater', label: 'Footer columns', fields: [
        { name: 'title', type: 'text', label: 'Column title' },
        { name: 'auto', type: 'select', label: 'Automatic links', options: [['', 'None'], ['industries', 'Industries'], ['pillars', 'Service pillars'], ['partners', 'Partners']] },
        { name: 'limit', type: 'number', label: 'Max automatic links' },
        { name: 'links', type: 'repeater', label: 'Links', fields: [
          { name: 'label', type: 'text', label: 'Label' }, { name: 'to', type: 'text', label: 'Link', noTranslate: true }] }] }
    ]
  },
  chatbot: {
    label: 'Website assistant texts', group: 'Site',
    help: 'What the “Ask Delaplex” chat assistant says first. Sales contacts, regions and limits are under Library → Chatbot (administrators).',
    fields: [
      { name: 'greeting', type: 'textarea', label: 'Greeting', help: 'First message after the visitor leaves their details. {name} becomes their first name.' },
      { name: 'starters', type: 'list', label: 'Suggested questions', help: 'Up to 4, shown as buttons.' },
      { name: 'note', type: 'text', label: 'Note under the chat', help: 'e.g. that answers are AI-generated from the website.' }
    ]
  },
  awardsPage: {
    label: 'Awards page', group: 'Pages', content: true,
    fields: [
      { name: 'hero', type: 'group', label: 'Page hero', fields: [
        { name: 'eyebrow', type: 'text', label: 'Eyebrow' }, { name: 'title', type: 'text', label: 'Headline' }, { name: 'lede', type: 'textarea', label: 'Intro paragraph' }] },
      { name: 'note', type: 'text', label: 'Footnote' }
    ]
  },
  i18n: {
    label: 'Translations', group: 'Site', special: 'i18n',
    help: 'Interface strings per language. Empty values fall back to English.'
  }
};

export const isCollection = name => Object.prototype.hasOwnProperty.call(collections, name);
export const isSingleton = name => Object.prototype.hasOwnProperty.call(singletons, name);

// Validate & normalise an item against its schema. Returns { data, errors }.
export function clean(fields, input) {
  const data = {}; const errors = [];
  for (const f of fields) {
    let v = input?.[f.name];
    switch (f.type) {
      case 'number': v = v === '' || v == null ? null : Number(v); if (v != null && Number.isNaN(v)) { errors.push(`${f.label} must be a number`); v = null; } break;
      case 'boolean': v = !!v; break;
      case 'list': case 'refs': v = Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : []; break;
      case 'repeater': v = Array.isArray(v) ? v.map(row => clean(f.fields, row).data) : []; break;
      case 'group': { const r = clean(f.fields, v || {}); v = r.data; errors.push(...r.errors); break; }
      case 'slug': v = String(v ?? '').trim().toLowerCase(); if (v && !new RegExp(f.pattern || '^[a-z0-9]+(?:-[a-z0-9]+)*$').test(v)) errors.push(`${f.label} may only contain lowercase letters, numbers and dashes`); break;
      default: v = v == null ? '' : String(v);
    }
    if (f.required && (v === '' || v == null || (Array.isArray(v) && !v.length))) errors.push(`${f.label} is required`);
    data[f.name] = v;
  }
  return { data, errors };
}

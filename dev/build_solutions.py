#!/usr/bin/env python3
"""Builds server/solutions/{index,mdm,diams,wms-lite}.html in the same layout as the service pages
(/services/{pillar}/{service}): page header with breadcrumb, sticky section bar, overview with figures and a
sidebar, challenges, what we deliver, strip, approach, FAQ and the dark "Get started" section with the form.
The markup uses the site's own CSS classes, so it looks and behaves like the other service pages.

Edit the CONTENT below, then run:   python3 dev/build_solutions.py
Links are written without the region ("/solutions/mdm"); the page script adds the visitor's region."""
import html, pathlib

OUT = pathlib.Path(__file__).resolve().parent.parent / 'server' / 'solutions'
e = lambda s: html.escape(str(s), quote=True)
ARR = ' <span class="arr" aria-hidden="true">→</span>'

COUNTRIES = ['United Arab Emirates', 'United States', 'Canada', 'México', 'United Kingdom', 'Deutschland', 'France', 'España', 'India', 'Australia', 'Japan', 'Singapore', 'Other']
TIMELINES = ['Immediately', 'Within 3 months', '3–6 months', '6–12 months', 'Just researching']
SOLUTIONS = [('mdm', 'MDM', 'Modern Data Management'), ('diams', 'DiAMS', 'Intelligent Asset Management'), ('wms-lite', 'WMS Lite', 'Warehouse management system')]

# Small additions the service pages do not need (price cards, the add-on table, two-line challenge items).
EXTRA_CSS = """<style>
main[data-sol] .sol-plans{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;margin-top:28px}
main[data-sol] .sol-plan{min-width:0;border:1px solid var(--line);border-top:4px solid var(--cyan);padding:22px;background:#fff;display:flex;flex-direction:column}
main[data-sol] .sol-plan.hot{border-color:var(--blue);border-top-color:var(--blue);box-shadow:0 16px 36px rgba(0,96,152,.14)}
main[data-sol] .sol-plan h4{font-family:var(--f-display);font-size:22px;margin:6px 0 4px}
main[data-sol] .sol-plan .sol-price{font-family:var(--f-display);font-size:clamp(20px,1.9vw,26px);line-height:1.2;font-weight:800;color:var(--ink);margin:6px 0 2px}
main[data-sol] .sol-plan .sol-price small{font-size:14px;font-weight:600;color:var(--slate)}
main[data-sol] .sol-plan ul{margin:16px 0 24px 18px;color:var(--slate)}
main[data-sol] .sol-plan ul li{margin:4px 0}
main[data-sol] .sol-plan .btn{margin-top:auto;width:100%;justify-content:space-between;white-space:normal;text-align:left}
main[data-sol] .sol-table{width:100%;border-collapse:collapse;margin-top:18px;font-size:15px}
main[data-sol] .sol-table th,main[data-sol] .sol-table td{padding:14px 18px;border:1px solid var(--line);text-align:left}
main[data-sol] .sol-table th{background:var(--ink);color:#fff;font-weight:700}
main[data-sol] .challenges strong{color:var(--ink)}
main[data-sol] .subnav a.on{color:var(--ink);border-color:var(--cyan)}
main[data-sol] .sol-sub{display:block;margin:28px 0 4px;color:var(--ink);font-family:var(--f-display);font-size:20px;font-weight:700}
@media(max-width:1000px){main[data-sol] .sol-plans{grid-template-columns:1fr}}
</style>"""


def btn(label, href, cls='btn btn-primary', interest=None, cta=None):
    a = f' data-interest="{e(interest)}"' if interest else ''
    c = f' data-cta="{e(cta)}"' if cta else ''
    return f'<a href="{e(href)}" class="{cls}"{a}{c}>{e(label)}{ARR}</a>'


def hero(p):
    crumbs = (f'<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span class="sep">/</span>'
              + (f'<a href="/solutions">Solutions</a><span class="sep">/</span><span style="color:#fff">{e(p["short"])}</span>' if p['slug'] else '<span style="color:#fff">Solutions</span>')
              + '</nav>')
    ctas = ''.join(btn(*c) if len(c) == 2 else btn(c[0], c[1], c[2], c[3] if len(c) > 3 else None) for c in p['ctas'])
    return (f'<section class="phero"><div class="phero-img"><img alt="" src="{e(p["img"])}"></div><div class="wrap">{crumbs}'
            f'<span class="eyebrow">{e(p["eyebrow"])}</span><h1 class="h-xl" style="font-size:clamp(40px,5.4vw,80px)">{e(p["title"])}</h1>'
            f'<p class="lede">{e(p["lede"])}</p><div class="hero-ctas" style="margin-top:32px">{ctas}</div></div></section>')


def subnav(items):
    return '<div class="subnav"><div class="wrap">' + ''.join(f'<a href="#{i}">{e(l)}</a>' for i, l in items) + '</div></div>'


def block(id_, eyebrow, title, inner):
    i = f' id="{id_}"' if id_ else ''
    return f'<div class="block rv in"{i}><span class="eyebrow">{e(eyebrow)}</span><h2 class="h-md">{e(title)}</h2>{inner}</div>'


def metrics(rows):
    return (f'<div class="metric-row" style="margin:28px 0 8px;grid-template-columns:repeat({len(rows)},1fr)">'
            + ''.join(f'<div><strong>{e(v)}</strong><span>{e(l)}</span></div>' for v, l in rows) + '</div>')


def prose(parts):
    """parts: ('p', text) | ('h2', text) | ('h3', text) | ('ul', [text or (bold, text)])"""
    out = []
    for kind, val in parts:
        if kind == 'ul':
            out.append('<ul>' + ''.join(f'<li><strong>{e(x[0])}</strong> {e(x[1])}</li>' if isinstance(x, tuple) else f'<li>{e(x)}</li>' for x in val) + '</ul>')
        else:
            out.append(f'<{kind}>{e(val)}</{kind}>')
    return '<div class="prose article-body" style="margin-top:24px">' + ''.join(out) + '</div>'


def challenges(items):
    return '<div class="challenges">' + ''.join(f'<div><span><strong>{e(t)}.</strong> {e(d)}</span></div>' if t else f'<div><span>{e(d)}</span></div>' for t, d in items) + '</div>'


def offerings(items, numbered=True):
    out = []
    for n, it in enumerate(items, 1):
        title, desc = it[0], it[1]
        more = f'<p style="margin-top:10px"><strong>Benefit:</strong> {e(it[2])}</p>' if len(it) > 2 and it[2] else ''
        link = f'<a href="{e(it[3][1])}" class="link-arrow" data-interest="{e(it[3][2])}" style="margin-top:14px;display:inline-flex">{e(it[3][0])}{ARR}</a>' if len(it) > 3 else ''
        num = f'<span class="mono">{n:02d}</span>' if numbered else ''
        out.append(f'<div>{num}<h4>{e(title)}</h4><p>{e(desc)}</p>{more}{link}</div>')
    return '<div class="offerings">' + ''.join(out) + '</div>'


def strip(title, text, label, interest=None):
    return (f'<div class="block rv in"><div class="cta-strip"><div><h4>{e(title)}</h4><p>{e(text)}</p></div>'
            + btn(label, '#enquire', 'btn btn-dark', interest, label + ' · mid-page') + '</div></div>')


def approach(steps):
    return f'<div class="approach" style="--steps:{len(steps)}">' + ''.join(f'<div><strong>{e(s)}</strong></div>' for s in steps) + '</div>'


def faq(items):
    return '<div class="faq">' + ''.join(f'<details><summary>{e(q)}</summary><p>{e(a)}</p></details>' for q, a in items) + '</div>'


def plans(items):
    out = []
    for p in items:
        hot = ' hot' if p.get('hot') else ''
        tag = '<span class="mono" style="color:var(--blue)">Most popular</span>' if p.get('hot') else '<span class="mono">Plan</span>'
        out.append(f'<div class="sol-plan{hot}">{tag}<h4>{e(p["name"])}</h4><p class="sol-price">{e(p["price"])}<small> /year</small></p>'
                   '<ul>' + ''.join(f'<li>{e(x)}</li>' for x in p['items']) + '</ul>'
                   + btn(f'Enquire about {p["name"]}', '#enquire', 'btn btn-dark', f'{p["name"]} plan') + '</div>')
    return '<div class="sol-plans">' + ''.join(out) + '</div>'


def table(head, rows):
    return ('<table class="sol-table"><thead><tr>' + ''.join(f'<th scope="col">{e(h)}</th>' for h in head) + '</tr></thead><tbody>'
            + ''.join('<tr>' + ''.join(f'<td>{e(c)}</td>' for c in r) + '</tr>' for r in rows) + '</tbody></table>')


def aside(p):
    more = ''.join(f'<a href="/solutions/{s}" class="{"on" if s == p["slug"] else ""}">{e(n)} · {e(d)}</a>' for s, n, d in SOLUTIONS)
    related = ''.join(f'<a href="{e(h)}">{e(l)}</a>' for l, h in p['related'])
    a = p['aside']
    return ('<aside class="cap-aside"><div class="aside-cta">'
            f'<span class="mono" style="color:var(--cyan)">{e(a[0])}</span><h4>{e(a[1])}</h4><p>{e(a[2])}</p>'
            + btn(a[3], '#enquire', 'btn btn-primary', a[4] if len(a) > 4 else None, a[3] + ' · sidebar').replace('class="btn btn-primary"', 'class="btn btn-primary" style="width:100%;justify-content:space-between"')
            + f'</div><div class="aside-box"><h5>More solutions</h5>{more}</div><div class="aside-box"><h5>Related services</h5>{related}</div></aside>')


def field(id_, label, name, kind='input', required=False, extra='', full=False, options=None):
    star = '*' if required else ''
    req = ' required=""' if required else ''
    cls = 'field full' if full else 'field'
    if kind == 'select':
        opts = ''.join(f'<option{" value=" + chr(34) + e(v) + chr(34) if v is not None else ""}>{e(t)}</option>' for v, t in options)
        ctl = f'<select id="{id_}" name="{name}"{req}>{opts}</select>'
    elif kind == 'textarea':
        ctl = f'<textarea id="{id_}" name="{name}" maxlength="5000"></textarea>'
    else:
        ctl = f'<input id="{id_}" name="{name}"{req}{extra}>'
    return f'<div class="{cls}"><label for="{id_}">{e(label)}{star}</label>{ctl}</div>'


def enquire(p):
    f = p['form']
    extra_fields = ''
    if f.get('interests'):
        extra_fields += field('so-in', 'I am interested in', 'interest', 'select', options=[(None, x) for x in f['interests']])
    if f.get('count'):
        extra_fields += field('so-nu', f['count'], 'count', extra=' inputmode="numeric" maxlength="20"')
    fields = (field('so-fn', 'First name', 'firstName', required=True, extra=' autocomplete="given-name" maxlength="100"')
              + field('so-ln', 'Last name', 'lastName', required=True, extra=' autocomplete="family-name" maxlength="100"')
              + field('so-em', 'Work email', 'email', required=True, extra=' type="email" autocomplete="email" maxlength="200"')
              + field('so-ph', 'Phone', 'phone', extra=' type="tel" autocomplete="tel" maxlength="40"')
              + field('so-co', 'Company', 'company', required=True, extra=' autocomplete="organization" maxlength="200"')
              + field('so-jt', 'Job title', 'jobTitle', extra=' autocomplete="organization-title" maxlength="120"')
              + field('so-ct', 'Country', 'country', 'select', required=True, options=[(None, c) for c in COUNTRIES])
              + field('so-tl', 'Timeline', 'timeline', 'select', options=[('', 'Select…')] + [(t, t) for t in TIMELINES])
              + extra_fields
              + field('so-msg', f['message'], 'message', 'textarea', full=True)
              + '<input tabindex="-1" autocomplete="off" aria-hidden="true" name="website" style="position:absolute;left:-9999px">'
              + '<label class="consent full"><input required="" type="checkbox" name="consent"> <span>I agree to Delaplex processing my data per its <a href="/legal/privacy" style="text-decoration:underline">Privacy Policy</a>. I can unsubscribe at any time.</span></label>'
              + f'<div class="full"><button class="btn btn-primary on-light">{e(f["button"])}{ARR}</button><p class="sol-msg" role="status" style="margin-top:14px"></p></div>')
    steps = ''.join(f'<li><strong>{e(t)}</strong><span>{e(d)}</span></li>' for t, d in [
        ('We review your request', 'Our solutions team reads it the same business day.'),
        ('A 30-minute discovery call', 'We talk through your goals, systems and timeline.'),
        ('A tailored demo', f'We show you {p["short"]} with your own scenarios and next steps.')])
    return (f'<section class="sec dark svc-enquire" id="enquire"><div class="wrap svc-enquire-grid"><div>'
            f'<span class="eyebrow">Get started</span><h2 class="h-lg" style="margin-top:14px">{e(p["enquire"][0])}</h2>'
            f'<p class="lede" style="margin-top:18px">{e(p["enquire"][1])}</p><ol class="svc-next">{steps}</ol>'
            f'<p class="svc-alt">Prefer email? <a href="/contact">Use the general contact form{ARR}</a></p></div>'
            f'<div class="gate"><span class="mono" style="color:var(--blue)">Solutions · {e(p["short"])}</span>'
            f'<h3 style="font-size:24px;margin:8px 0 20px">{e(f["title"])}</h3><form class="form">{fields}</form></div></div></section>')


def page(p):
    body = ''.join(p['blocks'])
    return (EXTRA_CSS + hero(p) + subnav(p['subnav'])
            + f'<section class="sec"><div class="wrap cap-layout"><div>{body}</div>{aside(p)}</div></section>' + enquire(p))


# ------------------------------------------------------------------ CONTENT ------------------------------------------------------------------
MDM = dict(
    slug='mdm', short='MDM', img='/uploads/stock-dashboard-laptop.jpg', eyebrow='Solutions · Data',
    title='Modern Data Management',
    lede='Unify, govern and trust your data. MDM delivers a centralized, metadata-driven platform for data discovery, observability and governance.',
    ctas=[('Try live demo', '#enquire', 'btn btn-primary', 'Live demo'), ('Book a free consultation', '#enquire', 'btn btn-ghost', 'Free consultation')],
    subnav=[('overview', 'Overview'), ('challenges', 'Challenges'), ('offerings', 'Capabilities'), ('options', 'Ways to start'), ('pricing', 'Pricing'), ('enquire', 'Get started')],
    related=[('Data Intelligence', '/services/digital-engineering/data-intelligence'), ('AI & Machine Learning', '/services/digital-engineering/ai-ml')],
    aside=('Talk to our data team', 'See MDM with your own data.', 'A guided demonstration built around your questions.', 'Try live demo', 'Live demo'),
    enquire=('Your path to a data-driven future starts here.', "Don't let fragmented data slow you down. MDM helps your teams move faster, collaborate better and make confident decisions."),
    form=dict(title='Request a demo or consultation', button='Send enquiry', message='Tell us about your data landscape',
              interests=['Live demo', 'Free consultation', 'Free SaaS trial', 'Enterprise deployment', 'Standard plan', 'Professional plan', 'Enterprise plan']),
)
MDM['blocks'] = [
    block('overview', 'Overview', 'Your unified platform for discovery, observability and governance.',
          metrics([('80+', 'data sources you can connect'), ('8', 'core capabilities'), ('3', 'pillars: discover, trust, govern')])
          + prose([('p', 'The Modern Data Management (MDM) solution is purpose-built to simplify the chaos. With a schema-first, API-centric architecture, MDM centralizes data and provides the visibility, control and trust your teams need to make data-driven decisions faster.'),
                   ('ul', ['Discover and understand data assets in real time.', 'Trace lineage and monitor data health.', 'Collaborate across departments with confidence.', 'Enforce governance policies and ensure compliance.']),
                   ('h2', 'Three core pillars of value'),
                   ('ul', [('Discover:', 'Find, explore and understand enterprise data assets with intelligent discovery and metadata insights.'),
                           ('Trust:', 'Ensure data reliability through quality monitoring, profiling and end-to-end lineage.'),
                           ('Govern:', 'Establish ownership, manage policies and secure enterprise data through centralized governance.')]),
                   ('h2', 'MDM advantages'),
                   ('ul', [('Built on open-source tools:', 'Powered by technologies like Airflow and Elastic, ensuring rapid innovation.'),
                           ('Simple, scalable, user-friendly:', 'Intuitive UI and streamlined architecture for technical and non-technical users alike.'),
                           ('Cost-effective:', 'A flexible alternative to expensive proprietary tools, with enterprise-grade capabilities.'),
                           ('360° visibility:', 'From ingestion to visualization, get full visibility into your data lifecycle.')]),
                   ('h2', 'Why choose MDM?'),
                   ('ul', [('Built on an open source stack:', 'Powered by technologies like Airflow and Elastic, continuously evolving.'),
                           ('Flexible & cost-effective:', 'Say goodbye to costly, rigid legacy tools.'),
                           ('Simple, intuitive UX:', 'Built for both technical and business users.'),
                           ('Complete data visibility:', 'From ETL to reporting, get a full 360° view.')])])),
    block('challenges', 'The challenge', 'Tame the complexity of the modern data stack.',
          '<p style="color:var(--slate);margin:-4px 0 18px">Multiple tools, platforms and disconnected systems create chaos and four key challenges. They stifle innovation, reduce productivity and compromise strategic decisions.</p>'
          + challenges([('Data discovery is a treasure hunt', 'Teams spend hours searching for the right datasets, often lacking context about source or ownership.'),
                        ('Low trust in data', 'Without clear lineage or quality checks, decision-makers are hesitant to act on insights.'),
                        ('Poor collaboration across teams', 'Data producers and consumers struggle to work together, causing delays and inconsistency.'),
                        ('Governance and compliance risks', 'A lack of centralized oversight leads to increased exposure to regulatory violations.')])),
    block('offerings', 'Capabilities', 'Why modern data teams choose MDM.', offerings([
        ('Unified modern data platform', 'Connect 80+ data sources, including databases, dashboards, pipelines and ML models.', 'Eliminate silos and enable a single source of truth.'),
        ('Intelligent data discovery', 'Search and explore with powerful filters, data profiles and automated tagging.', 'Cut down data search time and drive faster insights.'),
        ('End-to-end lineage', 'Track every transformation, from ingestion to dashboard.', 'Build trust and simplify impact analysis.'),
        ('Data quality & observability', 'Monitor data health, set quality rules and get real-time alerts.', 'Improve accuracy and reliability of analytics.'),
        ('Built-in collaboration tools', 'Leverage activity feeds, comments, ownership and tasks.', 'Encourage transparency and shared accountability.'),
        ('Centralized governance', 'Manage policies, roles and access control from one place.', 'Stay compliant with regulations such as GDPR and CCPA.'),
        ('AI-powered data intelligence', 'AI capabilities, intelligent chatbots and AI agents simplify data discovery, let you interact with enterprise metadata in natural language and generate meaningful insights.', 'Accelerate data discovery, automate metadata-related tasks and enable smarter decisions.'),
        ('BI & analytics integration', 'Integrate business intelligence and analytics platforms to access interactive dashboards, reports and visual insights within one data management environment.', 'Connect data management with business intelligence for faster, insight-driven decisions.')])),
    strip('Exploring Modern Data Management?', "Book a free consultation and we'll show you how MDM fits your data stack.", 'Book a free consultation', 'Free consultation'),
    block('options', 'Ways to start', 'Experience MDM on your terms.', offerings([
        ('Free SaaS trial', 'Try the platform for yourself as a hosted service and explore it with your team.', '', ('Start free trial', '#enquire', 'Free SaaS trial')),
        ('Live demo access', 'Explore MDM capabilities in a guided demonstration built around your questions.', '', ('Try live demo', '#enquire', 'Live demo')),
        ('Enterprise deployment', 'Discuss deployment options that fit your enterprise requirements.', '', ('Discuss enterprise deployment', '#enquire', 'Enterprise deployment'))])),
    block('pricing', 'Pricing', 'Pricing plans for Modern Data Management.',
          '<p style="color:var(--slate);margin-top:-4px">Flexible, scalable and built for your data needs. Choose the plan that matches your team’s scale, complexity and growth stage.</p>'
          + plans([dict(name='Standard', price='$11,999', items=['5 Authors', '5 Connectors', '50 Viewers', 'Data Catalog & Discovery', 'Basic Lineage']),
                   dict(name='Professional', price='$20,000–$30,000', hot=True, items=['10 Authors', '10 Connectors', '50 Viewers', '2 Premium Modules', 'Example: Business Glossary & Lineage']),
                   dict(name='Enterprise', price='$40,000+', items=['25+ Authors', 'Unlimited Viewers', 'All Premium Modules', 'Data Quality, AI and Privacy', 'Premium 24×7 Support'])])
          + '<span class="sol-sub">Need more power? Add-on modules anytime.</span>'
          + table(['Module', 'Annual price'], [('Advanced Lineage', '$8,000–$10,000'), ('Business Glossary & Governance', '$7,000–$8,000'), ('Data Quality & Profiling', '$7,000–$8,000'),
                                              ('Privacy & Access Control', '$6,000–$7,500'), ('AI/ML Insights', '$5,000'), ('Additional Connectors', 'Approximately $1,200 per connector')])),
]

DIAMS = dict(
    slug='diams', short='DiAMS', img='/uploads/stock-automated-facility.jpg', eyebrow='Solutions · Assets',
    title='DiAMS: Intelligent Asset Management',
    lede='Every asset, in clear view. DiAMS brings asset monitoring, maintenance, retail sales, location tracking, deployment workflows and registration into one application.',
    ctas=[('Request a demo', '#enquire'), ('Explore modules', '#offerings', 'btn btn-ghost')],
    subnav=[('overview', 'Overview'), ('offerings', 'Modules'), ('preview', 'Product preview'), ('approach', 'How it works'), ('roles', 'Roles'), ('faq', 'FAQ'), ('enquire', 'Get started')],
    related=[('Retail', '/industries/retail'), ('Manufacturing', '/industries/manufacturing'), ('Data Intelligence', '/services/digital-engineering/data-intelligence')],
    aside=('Talk to our asset team', 'See DiAMS in action.', 'A short walkthrough of the modules your teams would use.', 'Request a demo'),
    enquire=('Bring us your asset challenge.', 'Tell us what you manage and where it gets difficult. We will come back with a walkthrough built around your assets.'),
    form=dict(title='Request a DiAMS demo', button='Request a demo', message='What do you manage, and where does it get difficult?', count='Number of assets'),
)
DIAMS['blocks'] = [
    block('overview', 'Overview', 'Three focus areas. One connected operation.',
          metrics([('7', 'connected modules'), ('3', 'role-based views'), ('5', 'registration steps'), ('5', 'deployment stages')])
          + prose([('h3', 'Monitor: know how every asset is doing'), ('p', 'See fleet status, equipment health and alerts in one view.'),
                   ('ul', ['Fleet overview and health index', 'Temperature, power and connectivity readings', 'Alert feed by severity and location']),
                   ('h3', 'Maintain: plan the work before it piles up'), ('p', 'Organise preventive and follow-up work for your maintenance teams.'),
                   ('ul', ['Preventive maintenance schedule', 'AMC tickets and retrofit plans', 'Reverse logistics']),
                   ('h3', 'Grow: connect assets to retail results'), ('p', 'Follow store and product-line performance alongside the equipment.'),
                   ('ul', ['Sales by product line', 'Top stores, stock and sell-through', 'Refill and positioning guidance'])])),
    block('offerings', 'Modules', 'Everything your asset teams work with.', offerings([
        ('Global Dashboard', 'Fleet KPIs, health index and live alerts.'), ('Maintenance', 'Forecasts, schedules and tickets.'),
        ('Retail Sales', 'Store and product-line performance.'), ('Asset Profile', 'Identity, telemetry, lifecycle and history.'),
        ('Geo Tracking', 'Location, geofences and movement history.'), ('Workflow Kanban', 'New fitting and retrofit pipelines.'),
        ('Register Asset', 'A guided five-step setup.')])),
    block('preview', 'Product preview', 'A view for each team.',
          '<p style="color:var(--slate);margin-top:-4px">Illustrative data, not live results.</p>'
          + '<span class="sol-sub">Operational</span>' + metrics([('128', 'Total assets'), ('119', 'Online now'), ('6', 'Active alerts')])
          + '<span class="sol-sub">Maintenance</span>' + metrics([('14', 'Open tickets'), ('32', 'Scheduled maintenance'), ('5', 'Retrofit queue')])
          + '<span class="sol-sub">Retail sales</span>' + metrics([('2,450', 'Units sold'), ('86', 'Active stores'), ('4', 'Low stock alerts')])),
    strip('Planning an asset management rollout?', 'Get a walkthrough of DiAMS built around your fleet, sites and teams.', 'Request a demo'),
    block('approach', 'Onboarding', 'Register an asset in five steps.',
          approach(['Asset details', 'Device setup', 'Geofencing', 'Connectivity', 'Review and submit'])
          + '<span class="sol-sub" style="margin-top:40px">Follow each new fitting to sign-off</span>'
          + approach(['Site survey', 'Asset dispatch', 'Installation', 'Commissioning', 'Signed off'])),
    block('roles', 'Built for your role', 'Clarity for every team.', offerings([
        ('Operational teams', 'Watch the fleet, equipment health, connectivity and regional alerts.'),
        ('Maintenance teams', 'Review preventive work, tickets, retrofits and reverse logistics.'),
        ('Retail sales teams', 'Track sales, store performance, stock and recommendations.'),
        ('Asset administrators', 'Manage asset profiles, device details, geofences and registration.')], numbered=False)),
    block('faq', 'FAQ', 'Common questions.', faq([
        ('What is DiAMS?', 'DiAMS is Delaplex’s web-based Intelligent Asset Management platform.'),
        ('Who is it for?', 'Operational, maintenance, retail sales and asset administration teams.'),
        ('How is a new asset added?', 'A five-step wizard covers asset details, device setup, geofencing, connectivity and review.'),
        ('Do I need to install anything?', 'DiAMS is a browser-based application.')])),
]

WMS = dict(
    slug='wms-lite', short='WMS Lite', img='/uploads/stock-warehouse-tablet.jpg', eyebrow='Solutions · Warehouse',
    title='WMS Lite',
    lede='From dock to invoice, in one system. A web-based warehouse management system that helps your team receive goods, track stock, fulfil and ship orders, and bill customers.',
    ctas=[('Request a demo', '#enquire'), ('Explore features', '#overview', 'btn btn-ghost')],
    subnav=[('overview', 'Overview'), ('challenges', 'Challenges'), ('offerings', 'Modules'), ('approach', 'How work flows'), ('roles', 'Roles'), ('faq', 'FAQ'), ('enquire', 'Get started')],
    related=[('Warehouse Management (WMS)', '/services/supply-chain/warehouse-management'), ('Logistics & 3PL', '/industries/logistics')],
    aside=('Talk to our warehouse team', 'See WMS Lite with your workflow.', 'Show us how goods move through your operation, and we will walk you through it.', 'Request a demo'),
    enquire=('See your warehouse workflow in WMS Lite.', 'Show us how goods move through your operation, and we will walk you through it.'),
    form=dict(title='Request a WMS Lite demo', button='Send enquiry', message='How do goods move through your operation today?', count='Number of warehouses'),
)
WMS['blocks'] = [
    block('overview', 'Overview', 'Everything from arrival to dispatch.',
          metrics([('15', 'modules in one system'), ('4', 'operational areas'), ('1', 'web-based application')])
          + prose([('h3', 'Receive and store: bring goods in with control'),
                   ('p', 'Plan arrivals with purchase orders and advance shipping notices, receive them, and put them away with system-created tasks.'),
                   ('ul', ['Inbound appointments', 'Guided putaway', 'Cross-docking straight to outbound']),
                   ('h3', 'Manage inventory: know what you have and where'),
                   ('p', 'Follow balances, movements, holds and adjustments, with a transaction history behind stock movements.'),
                   ('ul', ['Cycle counting', 'Kitting and value-added services', 'Replenishment rules and dynamic slotting']),
                   ('h3', 'Fulfil and ship: move orders out the door'),
                   ('p', 'Take each order from allocation through waves, picking, packing and dispatch.'),
                   ('ul', ['Stock allocation and wave planning', 'Load, pack and ship', 'Return authorisations and disposition']),
                   ('h3', 'Run the operation: keep people, yard and billing in step'),
                   ('p', 'Manage labour and yard activity, and turn warehouse activity into 3PL invoices.'),
                   ('ul', ['Attendance and productivity', 'Gate, dock and trailer management', 'Rate cards, charges and invoices']),
                   ('h2', 'Why WMS Lite'),
                   ('ul', [('One application:', 'Receiving, storage, fulfilment, shipping and billing together.'),
                           ('Traceable stock:', 'Stock movements are recorded in an inventory ledger.'),
                           ('Shared data:', 'Inbound, outbound, returns and billing use the same master data.'),
                           ('Web-based:', 'Your team works in the browser.')])])),
    block('challenges', 'The challenge', 'Less guesswork on the warehouse floor.', challenges([
        ('Where is the stock?', 'Spreadsheets make locations and quantities hard to trust.'),
        ('What happened to it?', 'Without a movement history, discrepancies are hard to trace.'),
        ('Do the numbers match?', 'Separate tools for inbound, outbound and billing create rework.')])),
    block('offerings', 'Modules', '15 modules, one warehouse view.', offerings([
        ('Dashboard', 'Key warehouse figures at a glance.'), ('Master Data', 'One shared set of items, locations and partners.'),
        ('Inbound', 'Orders, receiving and putaway.'), ('Inventory', 'Balances, movements, holds and counts.'),
        ('Outbound', 'Allocation, waves, picking and packing.'), ('Shipping Execution', 'Shipments, carriers, labels and dispatch.'),
        ('Labor Management', 'Employees, attendance and productivity.'), ('3PL Billing', 'Rate cards, charges and invoices.'),
        ('Yard Management', 'Gates, docks and yard inventory.'), ('Dynamic Slotting', 'Activity-based item placement.'),
        ('Cross-Docking', 'Route inbound goods straight to outbound.'), ('Returns / RMA', 'Authorise, assess and process returns.'),
        ('Replenishment', 'Keep pick locations stocked.'), ('Notifications', 'Configure rules for operational events.'),
        ('Administration', 'Users, warehouses and settings.')])),
    strip('Replacing spreadsheets or an ageing WMS?', 'Get a walkthrough of WMS Lite built around how your warehouse works.', 'Request a demo'),
    block('approach', 'How work flows', 'Inbound, step by step.',
          approach(['Order or ASN', 'Receive', 'Putaway task', 'Confirm location', 'Stock added'])
          + '<span class="sol-sub" style="margin-top:40px">Outbound, step by step</span>'
          + approach(['Shipment order', 'Allocate', 'Wave', 'Pick', 'Pack and ship'])),
    block('roles', 'Built for your whole team', 'One system for every role.', offerings([
        ('Warehouse operators', 'Receive, put away, pick, pack and ship.'), ('Supervisors', 'Manage labour, yard, returns and replenishment.'),
        ('Billing and finance', 'Run 3PL charges and invoices.'), ('Administrators', 'Manage users, warehouses and settings.')], numbered=False)),
    block('faq', 'FAQ', 'Common questions.', faq([
        ('What is WMS Lite?', 'A web-based warehouse management system from Delaplex.'),
        ('Does it support 3PL billing?', 'Yes. It includes rate cards, activity charges and invoices.'),
        ('Can it handle returns?', 'Yes. Returns are authorised, assessed, given a disposition and posted to stock.'),
        ('How are users managed?', 'Administrators manage users and roles, warehouses and settings.')])),
]


def overview_page():
    cards = ''.join(
        f'<a href="/solutions/{s}" class="card rv in"><div class="cimg"><img alt="" loading="lazy" src="{e(img)}"><span class="tag">{e(tag)}</span></div>'
        f'<div class="cbody"><div class="meta"><span>{e(d)}</span></div><h3>{e(n)}</h3><p style="color:var(--slate);margin:6px 0 16px">{e(txt)}</p>'
        f'<span class="link-arrow" style="margin-top:auto">Explore {e(n)}{ARR}</span></div></a>'
        for s, n, d, img, tag, txt in [
            ('mdm', 'MDM', 'Modern Data Management', MDM['img'], 'Data', 'A centralized, metadata-driven platform for data discovery, observability and governance.'),
            ('diams', 'DiAMS', 'Intelligent Asset Management', DIAMS['img'], 'Assets', 'Monitor, maintain and deploy your assets from one application.'),
            ('wms-lite', 'WMS Lite', 'Warehouse management system', WMS['img'], 'Warehouse', 'Receive, store, fulfil, ship and bill in one web-based warehouse management system.')])
    head = dict(slug='', short='Solutions', img='/uploads/stock-developer-desk.jpg', eyebrow='Delaplex solutions',
                title='Software products for data, assets and warehouses',
                lede='Ready-to-use platforms built by Delaplex, backed by the same teams who deliver our services.',
                ctas=[('Explore the solutions', '#solutions'), ('Talk to an expert', '/contact', 'btn btn-ghost')])
    return (EXTRA_CSS + hero(head) + '<section class="sec" id="solutions"><div class="wrap">'
            '<span class="eyebrow rv in">Solutions</span><h2 class="h-md rv in">Choose a solution.</h2>'
            f'<div class="grid-3" style="gap:24px;margin-top:32px">{cards}</div></div></section>')


if __name__ == '__main__':
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / 'index.html').write_text(overview_page() + '\n')
    for p in (MDM, DIAMS, WMS):
        (OUT / f'{p["slug"]}.html').write_text(page(p) + '\n')
    print('written:', ', '.join(sorted(f.name for f in OUT.glob('*.html'))))

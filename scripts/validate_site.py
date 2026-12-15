#!/usr/bin/env python3
"""Validate the static multilingual site without third-party dependencies."""
from __future__ import annotations

import json
import re
import sys
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlparse

REPO = Path(__file__).resolve().parents[1]
SITE = REPO / 'site'
BASE = 'https://abhisheksonawane97.github.io/bhadra-agro-milk-customer-management/'
LANGS = {'en': 'en-IN', 'mr': 'mr-IN', 'hi': 'hi-IN'}
PAGE_KEYS = ('', 'cow-milk/', 'milk-home-delivery/', 'our-farm/', 'contact/')
FORM_FIELDS = {
    'name', 'phone', 'address', 'area', 'quantity', 'quantityMoreLitres',
    'dailyMilkRequirementLitres', 'preferredDeliveryPeriod', 'trialInterest', 'message', 'company'
}
REQUIRED_FIELDS = {'name', 'phone', 'address', 'quantity', 'preferredDeliveryPeriod', 'trialInterest'}


class PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ''
        self.title_open = False
        self.description = ''
        self.h1_count = 0
        self.canonical = []
        self.alternates = []
        self.meta_properties = {}
        self.jsonld_text = []
        self._in_jsonld = False
        self._jsonld_current = ''
        self.hrefs = []
        self.resources = []
        self.ids = set()
        self.forms = 0
        self.form_fields = set()
        self.form_values = {}
        self._select_name = None
        self._form_count = 0
        self.whatsapp = []

    def handle_starttag(self, tag, attrs) -> None:
        data = dict(attrs)
        if data.get('id'):
            self.ids.add(data['id'])
        if tag == 'title':
            self.title_open = True
        elif tag == 'h1':
            self.h1_count += 1
        elif tag == 'meta':
            if data.get('name', '').lower() == 'description':
                self.description = data.get('content', '')
            if data.get('property', '').startswith('og:'):
                self.meta_properties[data['property']] = data.get('content', '')
        elif tag == 'link':
            rel = data.get('rel', '').lower()
            if rel == 'canonical':
                self.canonical.append(data.get('href', ''))
            elif rel == 'alternate':
                self.alternates.append((data.get('hreflang', ''), data.get('href', '')))
            if data.get('href'):
                self.hrefs.append(data['href'])
                if rel == 'stylesheet':
                    self.resources.append(data['href'])
        elif tag == 'script':
            self._in_jsonld = data.get('type') == 'application/ld+json'
            if self._in_jsonld:
                self._jsonld_current = ''
            if data.get('src'):
                self.resources.append(data['src'])
        elif tag == 'a' and data.get('href'):
            self.hrefs.append(data['href'])
            if data['href'].startswith('https://wa.me/'):
                self.whatsapp.append(data['href'])
        elif tag == 'img' and data.get('src'):
            self.resources.append(data['src'])
        elif tag == 'form':
            self.forms += 1
            self._form_count += 1
        elif tag in ('input', 'select', 'textarea') and data.get('name'):
            name = data['name']
            self.form_fields.add(name)
            if tag == 'select':
                self._select_name = name
                self.form_values[name] = []
        elif tag == 'option' and self._select_name and 'value' in data:
            self.form_values[self._select_name].append(data['value'])

    def handle_endtag(self, tag) -> None:
        if tag == 'title':
            self.title_open = False
        elif tag == 'script' and self._in_jsonld:
            self.jsonld_text.append(self._jsonld_current)
            self._in_jsonld = False
        elif tag == 'select':
            self._select_name = None

    def handle_data(self, data) -> None:
        if self.title_open:
            self.title += data
        if self._in_jsonld:
            self._jsonld_current += data


def page_path(language: str, key: str) -> str:
    return (language + '/' if language != 'en' else '') + key


def expected_alternates(key: str) -> list[tuple[str, str]]:
    expected = [(tag, BASE + page_path(lang, key)) for lang, tag in LANGS.items()]
    expected.append(('x-default', BASE + key))
    return expected


def fail(message: str) -> None:
    raise AssertionError(message)


def check_local_target(page_url: str, reference: str, errors: list[str], source: str, *, asset=False) -> None:
    if reference.startswith(('mailto:', 'tel:', 'javascript:')):
        return
    resolved = urljoin(page_url, reference)
    parsed = urlparse(resolved)
    base = urlparse(BASE)
    if parsed.scheme not in ('http', 'https') or parsed.netloc != base.netloc:
        return
    if not parsed.path.startswith(base.path):
        errors.append(f'{source}: internal path escapes project base: {reference}')
        return
    relative = parsed.path[len(base.path):]
    target = SITE / relative
    if not relative or parsed.path.endswith('/'):
        target = target / 'index.html' if relative else SITE / 'index.html'
    if not target.is_file():
        errors.append(f'{source}: missing internal target {reference} -> {target.relative_to(REPO)}')
    elif asset and target.stat().st_size == 0:
        errors.append(f'{source}: empty shared asset {reference}')


def main() -> int:
    errors: list[str] = []
    titles: dict[str, str] = {}
    descriptions: dict[str, str] = {}
    page_rows = []
    route_groups = {}

    for lang in LANGS:
        for key in PAGE_KEYS:
            route = page_path(lang, key)
            file_path = SITE / (route + 'index.html' if route else 'index.html')
            if not file_path.is_file():
                errors.append(f'missing page: {route or "/"}')
                continue
            raw = file_path.read_text(encoding='utf-8')
            parser = PageParser()
            parser.feed(raw)
            page_url = BASE + route
            label = route or '/'
            if raw.lower().count('<!doctype html>') != 1:
                errors.append(f'{label}: expected one doctype')
            if parser.h1_count != 1:
                errors.append(f'{label}: expected one H1, found {parser.h1_count}')
            if not parser.title or not parser.description:
                errors.append(f'{label}: missing title or meta description')
            if parser.title in titles:
                errors.append(f'{label}: title duplicates {titles[parser.title]}')
            else:
                titles[parser.title] = label
            if parser.description in descriptions:
                errors.append(f'{label}: meta description duplicates {descriptions[parser.description]}')
            else:
                descriptions[parser.description] = label
            if parser.canonical != [page_url]:
                errors.append(f'{label}: canonical should be {page_url}, got {parser.canonical}')
            if parser.alternates != expected_alternates(key):
                errors.append(f'{label}: hreflang alternates do not match equivalent routes')
            expected_og = {
                'og:type': 'website', 'og:site_name': 'Bhadra Agro Milk',
                'og:title': parser.title, 'og:description': parser.description,
                'og:url': page_url, 'og:locale': {'en':'en_IN','mr':'mr_IN','hi':'hi_IN'}[lang]
            }
            for name, value in expected_og.items():
                if parser.meta_properties.get(name) != value:
                    errors.append(f'{label}: {name} mismatch')
            if parser.meta_properties.get('og:image') != BASE + 'assets/images/bhadra-agro-milk-logo.webp':
                errors.append(f'{label}: unexpected og:image')
            if len(parser.jsonld_text) != 1:
                errors.append(f'{label}: expected one JSON-LD block')
            else:
                try:
                    graph = json.loads(parser.jsonld_text[0])['@graph']
                    webpage = next(node for node in graph if node.get('@type') == 'WebPage')
                    if webpage.get('url') != page_url or webpage.get('inLanguage') != LANGS[lang]:
                        errors.append(f'{label}: WebPage JSON-LD URL/language mismatch')
                    if not any(node.get('@type') == 'Organization' and node.get('name') == 'Bhadra Agro Milk' for node in graph):
                        errors.append(f'{label}: Organization JSON-LD missing')
                    if not any(node.get('@type') == 'WebSite' for node in graph):
                        errors.append(f'{label}: WebSite JSON-LD missing')
                except (ValueError, KeyError, StopIteration, TypeError) as exc:
                    errors.append(f'{label}: invalid or incomplete JSON-LD ({exc})')
            for reference in parser.hrefs:
                if reference.startswith('#'):
                    if reference[1:] not in parser.ids:
                        errors.append(f'{label}: missing anchor target {reference}')
                    continue
                check_local_target(page_url, reference, errors, label)
            for reference in parser.resources:
                check_local_target(page_url, reference, errors, label, asset=True)
            expected_whatsapp_count = 2 if key == 'contact/' else 1
            if parser.whatsapp != ['https://wa.me/918329914036'] * expected_whatsapp_count:
                errors.append(f'{label}: expected correct WhatsApp links (found {len(parser.whatsapp)})')
            if not all(term in raw.lower() for term in ('₹68', 'raw', 'unpasteurized')) and lang == 'en':
                errors.append(f'{label}: confirmed product/price facts missing')
            if '₹65' in raw or '65/litre' in raw.lower() or '65 per litre' in raw.lower():
                errors.append(f'{label}: contains outdated ₹65 pricing')
            if any(term in raw.lower() for term in ('hdpe', 'bottle deposit', 'bottle return', 'family farm', 'lab-tested', 'laboratory tested', 'certified organic')):
                errors.append(f'{label}: contains an unverified farm, packaging, testing, or certification claim')
            translated_facts = {
                'mr': ('₹६८', 'कच्चे', 'अपाश्चराइज्ड'),
                'hi': ('₹68', 'कच्चा', 'बिना पाश्चुरीकरण')
            }
            if lang in translated_facts and not all(term in raw for term in translated_facts[lang]):
                errors.append(f'{label}: missing confirmed price/raw/unpasteurized wording')
            if key == 'contact/':
                if parser.forms != 1:
                    errors.append(f'{label}: expected one contact form')
                missing = FORM_FIELDS - parser.form_fields
                if missing:
                    errors.append(f'{label}: missing form fields {sorted(missing)}')
                missing_required = REQUIRED_FIELDS - parser.form_fields
                if missing_required:
                    errors.append(f'{label}: missing required fields {sorted(missing_required)}')
                if parser.form_values.get('preferredDeliveryPeriod') != ['', 'Morning', 'Evening']:
                    errors.append(f'{label}: invalid delivery-period option values')
                if parser.form_values.get('trialInterest') != ['', 'Yes', 'No']:
                    errors.append(f'{label}: invalid trial-interest option values')
                if 'company' not in raw or 'honeypot' not in raw or 'dailyMilkRequirementLitres' not in raw:
                    errors.append(f'{label}: missing honeypot or hidden daily quantity')
                if 'quantityMoreLitres' not in parser.form_fields or 'max="100"' not in raw or 'min="2.01"' not in raw:
                    errors.append(f'{label}: missing exact quantity control or bounds')
            elif parser.forms:
                errors.append(f'{label}: unexpected form outside Contact page')
            if key == 'contact/':
                route_groups[lang] = (parser.form_fields, parser.form_values)
            page_rows.append((route, parser))

    if len(titles) != 15:
        errors.append(f'expected 15 unique page titles, found {len(titles)}')
    if len(descriptions) != 15:
        errors.append(f'expected 15 unique descriptions, found {len(descriptions)}')
    if len(route_groups) == 3:
        baseline_fields, baseline_values = route_groups['en']
        for lang in ('mr', 'hi'):
            if route_groups[lang] != route_groups['en']:
                errors.append(f'{lang}: form field names or submitted values differ from English')
        if not FORM_FIELDS <= baseline_fields or not REQUIRED_FIELDS <= baseline_fields:
            errors.append('English contact form fields are incomplete')

    sitemap = SITE / 'sitemap.xml'
    try:
        root = ET.parse(sitemap).getroot()
        ns = {'s': 'http://www.sitemaps.org/schemas/sitemap/0.9', 'x': 'http://www.w3.org/1999/xhtml'}
        nodes = root.findall('s:url', ns)
        locations = [node.findtext('s:loc', namespaces=ns) for node in nodes]
        expected_locations = [BASE + page_path(lang, key) for lang in LANGS for key in PAGE_KEYS]
        if len(nodes) != 15 or len(set(locations)) != 15 or set(locations) != set(expected_locations):
            errors.append('sitemap must contain exactly the 15 unique project-page URLs')
        for node in nodes:
            loc = node.findtext('s:loc', namespaces=ns)
            rel = loc[len(BASE):] if loc and loc.startswith(BASE) else None
            match = next((key for key in PAGE_KEYS if rel is not None and rel.endswith(key)), None)
            # Home routes end in the language directory (or project base); identify via exact URL.
            if rel is not None:
                language = 'en'
                key = rel
                for candidate in ('mr/', 'hi/'):
                    if key.startswith(candidate):
                        language = candidate[:2]
                        key = key[len(candidate):]
                        break
                if key not in PAGE_KEYS:
                    errors.append(f'sitemap URL has unknown page route: {loc}')
                alternates = {(item.get('hreflang'), item.get('href')) for item in node.findall('x:link', ns)}
                if alternates != set(expected_alternates(key)):
                    errors.append(f'sitemap alternates mismatch for {loc}')
    except (ET.ParseError, OSError) as exc:
        errors.append(f'invalid sitemap XML: {exc}')

    robots = SITE / 'robots.txt'
    try:
        rules = robots.read_text(encoding='utf-8')
        if 'Disallow:' in rules or f'Sitemap: {BASE}sitemap.xml' not in rules:
            errors.append('robots.txt blocks paths or references the wrong sitemap')
    except OSError as exc:
        errors.append(f'missing robots.txt: {exc}')

    js = (SITE / 'assets/js/site.js').read_text(encoding='utf-8')
    if "dataset.invalidPhone" not in js or 'setCustomValidity' not in js:
        errors.append('client-side mobile-number validation is missing')
    if "dataset.unconfirmed" not in js or 'dataset.successMessage' not in js:
        errors.append('form success/failure confirmation handling is missing')

    app_script_path = REPO / 'apps-script/Code.gs'
    try:
        app_script = app_script_path.read_text(encoding='utf-8')
        for field in ('name', 'phone', 'address', 'area', 'quantity', 'quantityMoreLitres',
                      'dailyMilkRequirementLitres', 'preferredDeliveryPeriod', 'trialInterest', 'message'):
            if f'data.{field}' not in app_script:
                errors.append(f'Apps Script does not consume website field {field}')
        for contract in ("['Morning', 'Evening']", "['Yes', 'No']", 'cleanMessage_(data.message)',
                         'lead.deliveryPeriod', 'lead.trialInterest', 'lead.message'):
            if contract not in app_script:
                errors.append(f'Apps Script enquiry contract missing: {contract}')
    except OSError as exc:
        errors.append(f'missing Apps Script source: {exc}')

    if errors:
        print('\n'.join(f'FAIL: {error}' for error in errors), file=sys.stderr)
        return 1
    print('PASS: 15 routes, metadata, canonicals, hreflang, Open Graph, JSON-LD, internal links/assets, forms, sitemap, robots, and client-side status checks.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())

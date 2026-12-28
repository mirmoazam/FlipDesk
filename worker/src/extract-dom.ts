import type { Page } from 'playwright';

export interface ExtractedPageDetails {
  pageTitle: string;
  bodyText: string;
  visibleProductText: string;
  imageUrls: string[];
}

const MAX_VISIBLE_TEXT_CHARS = 55_000;
const MAX_IMAGE_URLS = 8;

// Kept as plain browser JS so tsx/esbuild keepNames helpers (__name) are never
// injected into the page evaluation context.
const BROWSER_EXTRACT_SCRIPT = `
((maxText, maxImages) => {
  function clean(raw) {
    return (raw || '')
      .replace(/\\u00A0/g, ' ')
      .replace(/[ \\t]+\\n/g, '\\n')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim();
  }

  var pageTitle = clean(document.title);
  var bodyText = clean(document.body ? document.body.innerText : '');
  var sections = [];
  var seenChunks = {};

  function addSection(heading, text) {
    var cleaned = clean(text);
    if (!cleaned || cleaned.length < 2) return;
    var sig = cleaned.slice(0, 120).toLowerCase();
    if (seenChunks[sig]) return;
    seenChunks[sig] = true;
    sections.push(heading + ':\\n' + cleaned);
  }

  var selectorGroups = [
    ['PRODUCT TITLE', '#productTitle, #title, h1'],
    ['BRAND / BYLINE', '#bylineInfo, [data-testid="brand"]'],
    ['PRICE', '#corePriceDisplay_desktop_feature_div, #corePrice_feature_div, #priceblock_ourprice, #priceblock_dealprice, [data-testid="price"]'],
    ['ABOUT THIS ITEM', '#feature-bullets'],
    ['PRODUCT OVERVIEW', '#productOverview_feature_div'],
    ['PRODUCT DETAILS / SPECS', '#detailBullets_feature_div, #productDetails_techSpec_section_1, #productDetails_detailBullets_sections1, #prodDetails, [id*="productDetails"]'],
    ['DESCRIPTION', '#productDescription, #aplus'],
  ];

  for (var i = 0; i < selectorGroups.length; i++) {
    var pair = selectorGroups[i];
    var el = document.querySelector(pair[1]);
    if (el && el.innerText) {
      addSection(pair[0], el.innerText.slice(0, 15000));
    }
  }

  var ldScripts = document.querySelectorAll('script[type="application/ld+json"]');
  var ldImages = [];
  for (var j = 0; j < ldScripts.length; j++) {
    var raw = (ldScripts[j].textContent || '').trim();
    if (!raw) continue;
    try {
      var parsed = JSON.parse(raw);
      var entries = Array.isArray(parsed) ? parsed : [parsed];
      for (var k = 0; k < entries.length; k++) {
        var entry = entries[k];
        if (!entry || typeof entry !== 'object') continue;
        var t = String(entry['@type'] || '').toLowerCase();
        if (t.indexOf('product') !== -1) {
          var summary = {};
          var keys = ['name', 'brand', 'model', 'mpn', 'gtin', 'gtin12', 'gtin13', 'sku', 'color', 'description', 'offers'];
          for (var m = 0; m < keys.length; m++) {
            var key = keys[m];
            if (key in entry) summary[key] = entry[key];
          }
          addSection('STRUCTURED PRODUCT DATA', JSON.stringify(summary).slice(0, 8000));
          var imgVal = entry.image;
          if (typeof imgVal === 'string') ldImages.push(imgVal);
          else if (Array.isArray(imgVal)) {
            for (var n = 0; n < imgVal.length; n++) {
              if (typeof imgVal[n] === 'string') ldImages.push(imgVal[n]);
            }
          }
        }
      }
    } catch (e) {}
  }

  var visibleProductText = sections.join('\\n\\n');
  if (visibleProductText.length < 250) {
    var mainEl = document.querySelector('#dp, #ppd, main, [role="main"], article');
    visibleProductText = clean((mainEl && mainEl.innerText) || bodyText);
  }
  visibleProductText = visibleProductText.slice(0, maxText);

  var imgSeen = {};
  var imgList = [];
  function pushImg(rawUrl) {
    if (!rawUrl || imgList.length >= maxImages) return;
    var trimmed = String(rawUrl).trim();
    if (!/^https?:\\/\\//i.test(trimmed)) return;
    if (/sprite|transparent-pixel|grey-pixel|icon|favicon|play-button|\\.svg(\\?|$)/i.test(trimmed)) return;
    if (imgSeen[trimmed]) return;
    imgSeen[trimmed] = true;
    imgList.push(trimmed);
  }

  var ogMeta = document.querySelector('meta[property="og:image"]');
  if (ogMeta) pushImg(ogMeta.getAttribute('content'));

  var landing = document.querySelector('#landingImage, #imgBlkFront');
  if (landing) {
    pushImg(landing.getAttribute('data-old-hires'));
    pushImg(landing.getAttribute('src'));
    var dyn = landing.getAttribute('data-a-dynamic-image');
    if (dyn) {
      try {
        var dynKeys = Object.keys(JSON.parse(dyn));
        for (var d = 0; d < Math.min(2, dynKeys.length); d++) pushImg(dynKeys[d]);
      } catch (e) {}
    }
  }

  for (var li = 0; li < ldImages.length; li++) pushImg(ldImages[li]);

  var altImgs = document.querySelectorAll('#altImages img, .imgTagWrapper img');
  for (var a = 0; a < altImgs.length; a++) {
    if (imgList.length >= maxImages) break;
    var src = altImgs[a].getAttribute('src') || '';
    var upgraded = src.replace(/\\._AC_[^.]+_\\./i, '.');
    pushImg(upgraded);
  }

  return {
    pageTitle: pageTitle,
    bodyText: bodyText,
    visibleProductText: visibleProductText,
    imageUrls: imgList,
  };
})(${MAX_VISIBLE_TEXT_CHARS}, ${MAX_IMAGE_URLS});
`;

/**
 * Reads visible product details from the single opened page without clicking,
 * crawling, submitting forms, or navigating away.
 */
export async function extractProductDetailsFromPage(page: Page): Promise<ExtractedPageDetails> {
  return (await page.evaluate(BROWSER_EXTRACT_SCRIPT)) as ExtractedPageDetails;
}

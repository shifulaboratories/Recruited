#!/bin/sh
# Assembles the landing page into _site/: site/ as written, plus the brand
# files it uses (favicon, social image and the app screens), copied from brand/ so there is one copy of each.
set -e
rm -rf _site
cp -r site _site
cp brand/logo/favicon.svg _site/favicon.svg
cp brand/github-graphics/social-preview-dark.png _site/og.png
# The app screens on the page are the README's, so there is one copy of each.
mkdir -p _site/media/app
cp .github/readme/*.webp _site/media/app/
# The manual, rendered from docs/ into _site/docs/, and the privacy policy at /privacy/.
node tools/build-docs.mjs
# The shared head, icons, nav and footer, and the analytics beacon.
node tools/site-includes.mjs _site

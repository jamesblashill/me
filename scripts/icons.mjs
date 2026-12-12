// Renders PNG icons from an SVG. Run: npm run icons
import { Resvg } from '@resvg/resvg-js';
import { writeFileSync } from 'node:fs';

const glyph = (scale) => `
  <g transform="translate(256 256) scale(${scale}) translate(-256 -256)">
    <path d="M118 340V200h34v20c10-15 26-24 46-24 22 0 38 10 46 27 11-17 29-27 51-27 34 0 54 22 54 58v86h-36v-80c0-22-10-33-28-33-19 0-31 13-31 35v78h-36v-80c0-22-10-33-28-33-19 0-32 13-32 35v78z" fill="#fff"/>
    <circle cx="384" cy="160" r="24" fill="#338ced"/>
  </g>`;

const icon = (size, { rounded = true, scale = 1 } = {}) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">
  <rect width="512" height="512" ${rounded ? 'rx="112"' : ''} fill="#111"/>
  ${glyph(scale)}
</svg>`;

const out = (name, svg, size) =>
  writeFileSync(`public/${name}`, new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng());

out('icon-192.png', icon(192, { rounded: false }), 192);
out('icon-512.png', icon(512, { rounded: false }), 512);
out('icon-maskable-512.png', icon(512, { rounded: false, scale: 0.78 }), 512);
out('apple-touch-icon.png', icon(180, { rounded: false }), 180);
writeFileSync('public/icon.svg', icon(512).trim() + '\n');
console.log('icons written');

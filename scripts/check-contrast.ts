function luminance(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => Number.parseInt(value.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map((channel) => (channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
}
function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const [light, dark] = a > b ? [a, b] : [b, a];
  return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
}
const checks = [
  { name: "light/base-primary", fg: "#191C21", bg: "#FFFFFF", min: 7 },
  { name: "light/canvas-secondary", fg: "#434B59", bg: "#F3F3EF", min: 4.5 },
  { name: "light/on-accent", fg: "#FFFFFF", bg: "#2352D8", min: 4.5 },
  { name: "light/danger-fg-on-bg", fg: "#A3231C", bg: "#FCE9E7", min: 4.5 },
  { name: "light/success-fg-on-bg", fg: "#146B43", bg: "#E6F4EC", min: 4.5 },
  { name: "dark/base-primary", fg: "#F2F3F5", bg: "#1B1D22", min: 7 },
  { name: "dark/canvas-secondary", fg: "#B6BCC8", bg: "#131417", min: 4.5 },
  { name: "dark/on-accent", fg: "#101623", bg: "#8FB0FF", min: 4.5 },
  { name: "hc/on-accent", fg: "#000000", bg: "#FFD84D", min: 7 },
  { name: "light/focus-on-base", fg: "#2C5FE6", bg: "#FFFFFF", min: 3 },
  { name: "dark/focus-on-base", fg: "#9CBBFF", bg: "#1B1D22", min: 3 },
];
const results = checks.map((check) => ({
  ...check,
  ratio: contrast(check.fg, check.bg),
  pass: contrast(check.fg, check.bg) >= check.min,
}));
const output = {
  generatedAt: new Date().toISOString(),
  standard: "WCAG 2.2 AA (1.4.3 / 1.4.11)",
  results,
  allPass: results.every((item) => item.pass),
};
console.log(JSON.stringify(output, null, 2));
if (!output.allPass) process.exit(1);

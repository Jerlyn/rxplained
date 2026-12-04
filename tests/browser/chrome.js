// Chromium for the suites: CHROME_PATH if set, otherwise the build Playwright installs
// (`npx playwright install chromium`).
module.exports = process.env.CHROME_PATH || require('playwright-core').chromium.executablePath();

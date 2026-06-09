const { chromium } = require('playwright');

async function main() {
  const display = process.env.DISPLAY || ':99';
  console.log(`Launching Chromium on display ${display}...`);
  
  const browser = await chromium.launch({
    headless: false, // Must be false to draw inside Xvfb
    args: [
      '--remote-debugging-port=9223',
      '--remote-debugging-address=127.0.0.1',
      '--remote-allow-origins=*',
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--window-position=0,0',
      '--window-size=1280,800',
      '--start-maximized',
      '--disable-dev-shm-usage',
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });

  console.log('Chromium started successfully.');

  // Create a default context and page
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 }
  });
  
  const page = await context.newPage();
  console.log('Navigating to Google asynchronously...');
  page.goto('https://www.google.com').catch(err => {
    console.error('Initial navigation failed:', err.message);
  });

  console.log('Browser is ready for remote control on CDP port 9222.');

  // Keep process running until terminated
  process.on('SIGINT', async () => {
    console.log('Stopping browser...');
    await browser.close();
    process.exit(0);
  });
  
  process.on('SIGTERM', async () => {
    console.log('Stopping browser...');
    await browser.close();
    process.exit(0);
  });
}

main().catch(err => {
  console.error('Error starting browser:', err);
  process.exit(1);
});

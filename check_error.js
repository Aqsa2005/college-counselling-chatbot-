import puppeteer from 'puppeteer';
(async () => {
    const browser = await puppeteer.launch();
    const page = await browser.newPage();
    page.on('console', msg => console.log('PAGE LOG:', msg.type(), msg.text()));
    page.on('pageerror', error => console.log('PAGE ERROR:', error.message));
    try {
        await page.goto('http://localhost:5173/dashboard', { waitUntil: 'networkidle2', timeout: 5000 });
    } catch(e) {
        console.log('GOTO ERROR:', e.message);
    }
    await new Promise(r => setTimeout(r, 2000));
    await browser.close();
})();

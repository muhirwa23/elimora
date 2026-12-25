// Renders notes.html to the sample lecture notes PDF used to record the landing-page video.
const { chromium } = await import(process.env.PW_MODULE || "playwright");
const b = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {});
const p = await b.newPage();
await p.goto(new URL("./notes.html", import.meta.url).href);
await p.pdf({ path: process.argv[2] || "/tmp/cell-respiration.pdf", format: "A4", printBackground: true });
await b.close();

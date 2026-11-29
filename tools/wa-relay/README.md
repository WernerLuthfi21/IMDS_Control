# IMDS WA Relay

Sends the queue from *Campaigns & auto WhatsApp* from a **dedicated** WhatsApp number linked by QR, on a PC that is on
during working hours. Setup: `docs/PANDUAN_SETUP_LENGKAP_ID.md` §6h.

```
cd tools/wa-relay
copy .env.example .env      # Windows (macOS/Linux: cp); fill RELAY_TOKEN
npm install
npm start                   # scan the QR once; keep the window open
```

`npm run dry-run` talks to the web app but sends nothing to WhatsApp; it only prints what it would send.

Unofficial client (Baileys): WhatsApp may restrict a number that sends automated messages. Use a dedicated number,
keep the daily cap low, and message only people who agreed (the web app enforces consent and STOP opt-outs).

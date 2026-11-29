  /* ---------------- WhatsApp blast: pure helpers (no DOM, no network) ----------------
     Free and within WhatsApp's rules: the Tracker prepares one message per recipient and opens it in WhatsApp
     (wa.me / WhatsApp Web / the WhatsApp app) with the text filled in. A person presses Send in WhatsApp.
     Nothing is sent by a robot, so no paid API and no unofficial client (which risks a ban of the number).
     Injected into the Tracker scope by app/imds-tracker/route.ts; unit-tested in tests/whatsapp-core.test.ts. */
  var WA_CORE = (function () {
    var PEOPLE = ["pic1", "pic2", "pic3", "staff", "spv", "dph", "gm", "md", "vp", "pd"];
    var LABEL = { pic1: "IMDS PIC 1", pic2: "IMDS PIC 2", pic3: "IMDS PIC 3", staff: "Marketing staff", spv: "Marketing supervisor", dph: "Department head", gm: "General manager", md: "Marketing director", vp: "Vice president director", pd: "President director" };
    var MAX_TEXT = 3500;

    /** One phone number → international digits without "+", or "" when it cannot be a WhatsApp number.
        Indonesian forms: 0812…, 812…, +62 812…, 62812…, (021) 123… (landline, kept but flagged). */
    function normPhone(raw) {
      var s = String(raw == null ? "" : raw).replace(/\b(ext|ext\.|extn|x)\s*\d+\s*$/i, "").trim();
      if (!s) return "";
      var plus = /^\s*(\+|00)/.test(s);
      var d = s.replace(/^\s*00/, "").replace(/\D/g, "");
      if (!d) return "";
      if (!plus) {
        if (d.indexOf("62") === 0) { /* already international */ }
        else if (d[0] === "0") d = "62" + d.slice(1);
        else if (d[0] === "8" && d.length >= 9 && d.length <= 13) d = "62" + d;
        else if (d.length < 10) return "";
      }
      if (d.indexOf("620") === 0) d = "62" + d.slice(3);
      return /^[1-9]\d{8,14}$/.test(d) ? d : "";
    }
    /** A cell may hold several numbers: "0812-1111-2222 / 0813 3333 4444; +62 21 555 666". */
    function splitPhones(raw) {
      var out = [];
      String(raw == null ? "" : raw).split(/[\/,;|\n]+|\s(?:or|atau|dan|and)\s/i).forEach(function (part) {
        var d = normPhone(part);
        if (d && out.indexOf(d) < 0) out.push(d);
      });
      return out;
    }
    /** Indonesian mobile numbers start 628…; anything else may be a landline without WhatsApp. */
    function isMobile(d) { return /^628\d{7,12}$/.test(d) || (!/^62/.test(d) && d.length >= 10); }
    function mask(d) { d = String(d || ""); return d.length < 7 ? "+" + d : "+" + d.slice(0, 5) + "•••" + d.slice(-3); }
    function pretty(d) { d = String(d || ""); return d.indexOf("62") === 0 ? "+62 " + d.slice(2).replace(/(\d{3})(\d{3,4})(\d{0,5})/, function (_, a, b, c) { return [a, b, c].filter(Boolean).join("-"); }) : "+" + d; }

    /** Recipients for one directory entry, in the order the Tracker uses for e-mail "To":
        IMDS PIC 1–3 and additional contacts marked "To"; without any of them, marketing staff / supervisor, then
        department head / GM (when fallback is on). Each number appears once. */
    function recipients(entry, opts) {
      var o = opts || {}, f = (entry && entry.f) || {}, x = Array.isArray(entry && entry.x) ? entry.x : [];
      var seen = {}, list = [];
      function add(name, role, raw, group) {
        splitPhones(raw).forEach(function (d) {
          if (seen[d]) return; seen[d] = 1;
          list.push({ phone: d, name: String(name || "").trim(), role: role, group: group, mobile: isMobile(d) });
        });
      }
      ["pic1", "pic2", "pic3"].forEach(function (p) { add(f[p + "_name"], LABEL[p], f[p + "_phone"], "pic"); });
      x.forEach(function (c) { if (c && (c.role || "cc") === "to") add(c.name, c.position || "Additional contact", c.phone, "pic"); });
      if (!list.length && o.fallbackMid !== false) {
        ["staff", "spv"].forEach(function (p) { add(f[p + "_name"], LABEL[p], f[p + "_phone"], "mid"); });
        if (!list.length) ["dph", "gm"].forEach(function (p) { add(f[p + "_name"], LABEL[p], f[p + "_phone"], "mid"); });
      }
      return list;
    }
    /** Who actually gets a message: the first mobile number, or every mobile number. Landlines only when nothing else. */
    function pick(list, mode) {
      var mob = list.filter(function (r) { return r.mobile; });
      var base = mob.length ? mob : list;
      return mode === "all" ? base.slice() : base.slice(0, 1);
    }

    function fill(tpl, ctx) {
      return String(tpl || "").replace(/\{([a-z_]+)\}/gi, function (m, k) {
        var v = ctx[k.toLowerCase()];
        return v == null ? m : String(v);
      });
    }
    /** Part lines for a chat: short, one per line, capped so the message stays readable and the link stays short. */
    function partList(parts, max, fmtDate) {
      var n = max || 25, lines = parts.slice(0, n).map(function (r, i) {
        var bits = [(i + 1) + ". " + (r.partNo || "—")];
        if (r.partName) bits.push(r.partName);
        if (r.model) bits.push(r.model);
        if (r.targetDate && fmtDate) bits.push("plan " + fmtDate(r.targetDate));
        var line = bits.join(" · ");
        if (r.status === "rejected") line += " · *REJECTED, please resubmit*";
        else if (r.pastDue) line += " · *past due*";
        return line;
      });
      if (parts.length > n) lines.push("…and " + (parts.length - n) + " more (see our e-mail)");
      return lines.join("\n");
    }
    function clip(text) { text = String(text || ""); return text.length > MAX_TEXT ? text.slice(0, MAX_TEXT - 1) + "…" : text; }
    /** where: "web" = WhatsApp Web (one browser tab is reused), "app" = the installed WhatsApp app, "link" = wa.me. */
    function link(phone, text, where) {
      var t = encodeURIComponent(clip(text));
      if (where === "app") return "whatsapp://send?phone=" + phone + "&text=" + t;
      if (where === "web") return "https://web.whatsapp.com/send?phone=" + phone + "&text=" + t;
      return "https://wa.me/" + phone + "?text=" + t;
    }
    /** Days since the last WhatsApp to this supplier (from the shared log), or null. */
    function daysSince(iso, now) {
      if (!iso) return null; var t = Date.parse(iso); if (!isFinite(t)) return null;
      return Math.floor(((now || Date.now()) - t) / 86400000);
    }

    var TEMPLATES = [
      { id: "id-followup", name: "Follow-up · Bahasa Indonesia", body: "Selamat {greeting} Bapak/Ibu {name},\n\nKami dari TMMIN Material Engineering ingin mengingatkan data IMDS {supplier} yang belum kami terima ({count} part):\n\n{partlist}\n\nMohon dapat disubmit melalui IMDS paling lambat {deadline}. Detail sudah kami kirim melalui e-mail. Jika ada kendala, silakan balas pesan ini.\n\nTerima kasih,\n{sender}\nTMMIN Material Engineering" },
      { id: "en-followup", name: "Follow-up · English", body: "Good {greeting_en} {name},\n\nThis is TMMIN Material Engineering. The IMDS data of {supplier} for these {count} part(s) has not reached us yet:\n\n{partlist}\n\nPlease submit it in IMDS no later than {deadline}. The details are in our e-mail. If anything is unclear, just reply here.\n\nThank you,\n{sender}\nTMMIN Material Engineering" },
      { id: "id-short", name: "Short reminder · Bahasa Indonesia", body: "Bapak/Ibu {name}, mohon cek e-mail kami terkait IMDS {supplier} ({count} part belum diterima, batas {deadline}). Terima kasih. — {sender}, TMMIN ME" }
    ];
    var COMMUNITY = "Selamat {greeting} rekan-rekan supplier,\n\nPengingat IMDS dari TMMIN Material Engineering: saat ini masih ada {parts} part dari {suppliers} supplier yang belum kami terima.\n\n{deadlines}\n\nMohon cek e-mail dari kami dan submit melalui IMDS sebelum batas waktu. Terima kasih.\n{sender}";

    function greeting(now) {
      var h = (now || new Date()).getHours();
      return h < 11 ? "pagi" : h < 15 ? "siang" : h < 18 ? "sore" : "malam";
    }
    function greetingEn(now) { var h = (now || new Date()).getHours(); return h < 12 ? "morning" : h < 18 ? "afternoon" : "evening"; }

    return { normPhone: normPhone, splitPhones: splitPhones, isMobile: isMobile, mask: mask, pretty: pretty, recipients: recipients, pick: pick, fill: fill, partList: partList, clip: clip, link: link, daysSince: daysSince, greeting: greeting, greetingEn: greetingEn, TEMPLATES: TEMPLATES, COMMUNITY: COMMUNITY, PEOPLE: PEOPLE, MAX_TEXT: MAX_TEXT };
  })();
  /* The same file is imported by the React Tracker (lib/followup/whatsapp-core.ts); inside the legacy page there is no module. */
  if (typeof module !== "undefined" && module.exports) module.exports = WA_CORE;

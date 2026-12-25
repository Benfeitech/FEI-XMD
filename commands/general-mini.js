export default [
  {
    name: "vcf",
    aliases: ["contactgain"],
    category: "General",
    description: "Show contact-gain session links and the session management website.",
    run: async ctx => {
      await ctx.reply([
        "╭━━〔 📇 𝐕𝐂𝐅 · 𝐂𝐎𝐍𝐓𝐀𝐂𝐓 𝐆𝐀𝐈𝐍 〕━━┈⊷",
        "┃ Join any contact-gain session below:",
        "┃",
        "┃ ❶ https://www.viewsbooster.com.ng/upload/85651d57ae16",
        "┃ ❷ https://www.viewsbooster.com.ng/upload/4ec73ef59f71",
        "┃ ❸ https://www.viewsbooster.com.ng/upload/34c070610147",
        "┃ ❹ https://www.viewsbooster.com.ng/upload/4cf2e1782da2",
        "╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━┈⊷",
        "",
        "🛠️ Create and manage your own session:",
        "https://www.viewsbooster.com.ng/",
        "",
        "🤖 Pair your free FEI XMD bot:",
        String(ctx.config.botUrl || "https://fei-xmd.benfeilab.com")
      ].join("\n"));
    }
  },
  {
    name: "gitclone",
    category: "General",
    description: "Show the official FEI XMD pairing website.",
    run: async ctx => {
      await ctx.reply([
        "╭━━〔 🤖 𝐅𝐑𝐄𝐄 𝐅𝐄𝐈 𝐗𝐌𝐃 〕━━┈⊷",
        "┃ Want your own free FEI XMD bot?",
        "┃ Visit the official pairing website below,",
        "┃ enter your WhatsApp number, then follow",
        "┃ the on-screen steps to link your account.",
        "╰━━━━━━━━━━━━━━━━━━━━━━┈⊷",
        "",
        "🔗 Official pairing website:",
        String(ctx.config.botUrl || "https://fei-xmd.benfeilab.com")
      ].join("\n"));
    }
  }
];
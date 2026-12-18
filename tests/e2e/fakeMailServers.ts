import net from "node:net";

export interface FakeSmtpServer {
  port: number;
  messages: string[];
  close: () => Promise<void>;
}

export interface FakeImapServer {
  port: number;
  close: () => Promise<void>;
}

const RAW_MESSAGES = [
  {
    uid: 1,
    flags: "",
    subject: "Welcome to Lume Mail",
    from: "Lume Team <team@example.test>",
    date: "Wed, 16 Dec 2026 10:00:00 +0000",
    messageId: "<welcome@example.test>",
    body: "Your mailbox is connected and messages sync with your email provider.",
    htmlBody:
      '<div style="font-family:sans-serif"><h2>Welcome to Lume Mail</h2><p>Your mailbox is <strong>connected</strong> and messages sync with your email provider.</p><p><a href="https://example.test/start">Start here</a></p></div>',
  },
  {
    uid: 2,
    flags: "\\Flagged",
    subject: "Quarterly roadmap review",
    from: "Product <product@example.test>",
    date: "Tue, 15 Dec 2026 10:00:00 +0000",
    messageId: "<roadmap@example.test>",
    body: "Can we review the roadmap on Friday at 2 PM?\n\nJoin here: <https://example.test/roadmap>\nOr at https://example.test/meet",
  },
  {
    uid: 3,
    flags: "",
    subject: "Monthly team summary",
    from: "Finance <finance@example.test>",
    date: "Mon, 14 Dec 2026 10:00:00 +0000",
    messageId: "<finance@example.test>",
    body: "Here is the monthly summary for the team review.",
  },
].map((message) => {
  const htmlBody = "htmlBody" in message && typeof message.htmlBody === "string" ? message.htmlBody : "";
  const boundary = "lume-e2e-boundary";
  const bodyContent = htmlBody
    ? [
        `--${boundary}`,
        'Content-Type: text/plain; charset="utf-8"',
        "",
        message.body,
        `--${boundary}`,
        'Content-Type: text/html; charset="utf-8"',
        "",
        htmlBody,
        `--${boundary}--`,
      ].join("\r\n")
    : message.body;
  const raw = [
    `From: ${message.from}`,
    "To: e2e-mail@example.test",
    `Subject: ${message.subject}`,
    `Date: ${message.date}`,
    `Message-ID: ${message.messageId}`,
    "MIME-Version: 1.0",
    htmlBody
      ? `Content-Type: multipart/alternative; boundary="${boundary}"`
      : 'Content-Type: text/plain; charset="utf-8"',
    "",
    bodyContent,
  ].join("\r\n");
  return { ...message, raw, rawBytes: Buffer.from(raw, "utf8") };
});

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        reject(new Error("Missing test server port"));
        return;
      }
      resolve(address.port);
    });
  });
}

function closeServer(server: net.Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

export async function startFakeSmtpServer(): Promise<FakeSmtpServer> {
  const messages: string[] = [];
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    socket.write("220 fake-smtp ESMTP ready\r\n");
    let buffer = "";
    let inData = false;
    let dataLines: string[] = [];
    let authStep: "none" | "plain" | "login-user" | "login-pass" = "none";
    const send = (line: string) => socket.write(`${line}\r\n`);
    const processLine = (line: string) => {
      if (inData) {
        if (line === ".") {
          messages.push(dataLines.join("\n"));
          dataLines = [];
          inData = false;
          send("250 2.0.0 Message accepted");
        } else {
          dataLines.push(line.startsWith("..") ? line.slice(1) : line);
        }
        return;
      }
      if (authStep === "plain") {
        authStep = "none";
        send("235 2.7.0 Authentication successful");
        return;
      }
      if (authStep === "login-user") {
        authStep = "login-pass";
        send("334 UGFzc3dvcmQ6");
        return;
      }
      if (authStep === "login-pass") {
        authStep = "none";
        send("235 2.7.0 Authentication successful");
        return;
      }
      const upper = line.toUpperCase();
      if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
        send("250-fake-smtp");
        send("250-AUTH PLAIN LOGIN");
        send("250 SIZE 10485760");
      } else if (upper.startsWith("AUTH PLAIN")) {
        if (upper.trim() === "AUTH PLAIN") {
          authStep = "plain";
          send("334 ");
        } else {
          send("235 2.7.0 Authentication successful");
        }
      } else if (upper.startsWith("AUTH LOGIN")) {
        authStep = "login-user";
        send("334 VXNlcm5hbWU6");
      } else if (upper.startsWith("MAIL FROM") || upper.startsWith("RCPT TO")) {
        send("250 2.1.0 OK");
      } else if (upper === "DATA") {
        inData = true;
        dataLines = [];
        send("354 End data with <CR><LF>.<CR><LF>");
      } else if (upper === "RSET" || upper === "NOOP") {
        send("250 OK");
      } else if (upper === "QUIT") {
        send("221 2.0.0 Bye");
        socket.end();
      } else {
        send("250 OK");
      }
    };
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let idx = buffer.indexOf("\n");
      while (idx >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        processLine(line);
        idx = buffer.indexOf("\n");
      }
    });
  });
  const port = await listen(server);
  return {
    port,
    messages,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await closeServer(server);
    },
  };
}

export async function startFakeImapServer(): Promise<FakeImapServer> {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.setEncoding("utf8");
    socket.write("* OK [CAPABILITY IMAP4rev1] Fake IMAP ready\r\n");
    let buffer = "";
    const send = (text: string | Buffer) => socket.write(text);
    const messageByUid = (uid: number) => RAW_MESSAGES.find((message) => message.uid === uid);

    const handleFetch = (tag: string, args: string) => {
      const match = /^([^\s]+)\s+(.*)$/.exec(args.trim());
      const sequence = match?.[1] ?? "";
      const firstSequence = sequence.split(":")[0] ?? "";
      const uid =
        firstSequence === "*" ? RAW_MESSAGES[RAW_MESSAGES.length - 1]!.uid : Number.parseInt(firstSequence, 10);
      const message = messageByUid(uid);
      if (!message) {
        send(`${tag} OK FETCH completed\r\n`);
        return;
      }
      const header = `* ${message.uid} FETCH (UID ${message.uid} FLAGS (${message.flags}) INTERNALDATE "16-Dec-2026 10:00:00 +0000" RFC822.SIZE ${message.rawBytes.length} BODY[] {${message.rawBytes.length}}\r\n`;
      send(Buffer.concat([Buffer.from(header, "utf8"), message.rawBytes, Buffer.from(")\r\n", "utf8")]));
      send(`${tag} OK FETCH completed\r\n`);
    };

    const processLine = (line: string) => {
      if (!line.trim()) return;
      const parts = line.split(" ");
      const tag = parts[0] ?? "*";
      const first = (parts[1] ?? "").toUpperCase();
      const second = (parts[2] ?? "").toUpperCase();
      if (first === "CAPABILITY") {
        send(`* CAPABILITY IMAP4rev1\r\n${tag} OK CAPABILITY completed\r\n`);
      } else if (first === "LOGIN" || first === "AUTHENTICATE") {
        send(`${tag} OK [CAPABILITY IMAP4rev1] Logged in\r\n`);
      } else if (first === "SELECT" || first === "EXAMINE") {
        send(
          "* 3 EXISTS\r\n* 0 RECENT\r\n* OK [UNSEEN 1] First unseen\r\n* OK [UIDVALIDITY 1] UIDs valid\r\n* OK [UIDNEXT 4] Predicted next UID\r\n* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)\r\n* OK [PERMANENTFLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft \\*)] Limited\r\n",
        );
        send(`${tag} OK [READ-WRITE] SELECT completed\r\n`);
      } else if (first === "LIST" || first === "LSUB") {
        send('* LIST (\\HasNoChildren) "/" "INBOX"\r\n');
        send(`${tag} OK LIST completed\r\n`);
      } else if (first === "UID" && second === "SEARCH") {
        send(`* SEARCH ${RAW_MESSAGES.map((message) => message.uid).join(" ")}\r\n${tag} OK SEARCH completed\r\n`);
      } else if (first === "SEARCH") {
        send(`* SEARCH ${RAW_MESSAGES.map((message) => message.uid).join(" ")}\r\n${tag} OK SEARCH completed\r\n`);
      } else if (first === "UID" && second === "FETCH") {
        handleFetch(tag, parts.slice(3).join(" "));
      } else if (first === "FETCH") {
        handleFetch(tag, parts.slice(2).join(" "));
      } else if (first === "UID" && second === "STORE") {
        send(`${tag} OK STORE completed\r\n`);
      } else if (first === "LOGOUT") {
        send(`* BYE Logging out\r\n${tag} OK LOGOUT completed\r\n`);
        socket.end();
      } else if (first === "ID" || first === "NOOP" || first === "UNSELECT" || first === "CLOSE") {
        if (first === "ID") send("* ID NIL\r\n");
        send(`${tag} OK ${first} completed\r\n`);
      } else {
        send(`${tag} OK ${first} completed\r\n`);
      }
    };

    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let idx = buffer.indexOf("\n");
      while (idx >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, "");
        buffer = buffer.slice(idx + 1);
        processLine(line);
        idx = buffer.indexOf("\n");
      }
    });
  });
  const port = await listen(server);
  return {
    port,
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await closeServer(server);
    },
  };
}

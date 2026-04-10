import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { createServer as createViteServer } from "vite";
import path from "path";
import { fileURLToPath } from "url";
import pkg from 'whatsapp-web.js';
const { Client, LocalAuth } = pkg;
import qrcode from 'qrcode';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    }
  });

  const PORT = 3000;

  app.use(express.json());

  // WhatsApp Client Setup
  let clientStatus = "disconnected";
  let qrCodeData = "";

  const client = new Client({
    authStrategy: new LocalAuth(),
    puppeteer: {
      args: ['--no-sandbox', '--disable-setuid-sandbox'],
      headless: true,
    }
  });

  client.on('qr', (qr) => {
    qrCodeData = qr;
    clientStatus = "qr-ready";
    console.log('QR RECEIVED', qr);
    qrcode.toDataURL(qr, (err, url) => {
      if (!err) {
        io.emit('whatsapp-qr', url);
      }
    });
    io.emit('whatsapp-status', clientStatus);
  });

  client.on('ready', () => {
    clientStatus = "connected";
    qrCodeData = "";
    console.log('Client is ready!');
    io.emit('whatsapp-status', clientStatus);
  });

  client.on('authenticated', () => {
    clientStatus = "authenticated";
    console.log('AUTHENTICATED');
    io.emit('whatsapp-status', clientStatus);
  });

  client.on('auth_failure', msg => {
    clientStatus = "auth-failure";
    console.error('AUTHENTICATION FAILURE', msg);
    io.emit('whatsapp-status', clientStatus);
  });

  client.on('disconnected', (reason) => {
    clientStatus = "disconnected";
    console.log('Client was logged out', reason);
    io.emit('whatsapp-status', clientStatus);
  });

  // Basic Message Handler
  client.on('message', async msg => {
    console.log('MESSAGE RECEIVED', msg.body);
    
    // Notify frontend of new message
    io.emit('new-message', {
      from: msg.from,
      body: msg.body,
      timestamp: Date.now()
    });

    // If it's a command
    if (msg.body.startsWith('!')) {
      const command = msg.body.split(' ')[0].substring(1);
      if (command === 'ping') {
        msg.reply('pong');
        return;
      }
    }

    // AI Response logic
    // The frontend will listen for 'new-message' and if it's the active "Brain", 
    // it will call Gemini and emit 'ai-reply'
  });

  io.on('connection', (socket) => {
    console.log('Socket connected:', socket.id);
    socket.emit('whatsapp-status', clientStatus);
    if (qrCodeData) {
      qrcode.toDataURL(qrCodeData, (err, url) => {
        if (!err) socket.emit('whatsapp-qr', url);
      });
    }

    socket.on('ai-reply', async (data) => {
      const { to, text } = data;
      try {
        await client.sendMessage(to, text);
        console.log('AI Reply sent to', to);
      } catch (err) {
        console.error('Failed to send AI reply:', err);
      }
    });
  });
  app.get("/api/whatsapp/status", (req, res) => {
    res.json({ status: clientStatus, hasQr: !!qrCodeData });
  });

  app.post("/api/whatsapp/initialize", (req, res) => {
    if (clientStatus === "disconnected" || clientStatus === "auth-failure") {
      client.initialize().catch(err => {
        console.error("Failed to initialize WhatsApp:", err);
      });
      res.json({ message: "Initializing..." });
    } else {
      res.json({ message: "Already initializing or connected" });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();

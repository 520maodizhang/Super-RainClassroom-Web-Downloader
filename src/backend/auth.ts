import { getConfigSync, updateConfig } from "./config";

/**
 * Interface representing the JSON message sent back to the frontend client
 */
export interface AuthSocketMessage {
  type: "qr" | "success" | "error" | "status";
  image?: string;
  sessionid?: string;
  message?: string;
}

/**
 * POST the WeChat login credentials to the configured site.
 * Retries transient network failures (ECONNRESET etc.), which are common on
 * the Changjiang endpoint.
 */
async function postWebLogin(userId: string, auth: string): Promise<Response> {
  const site = getConfigSync().yuketangUrl;
  const body = JSON.stringify({ UserID: userId, Auth: auth });
  let lastError: any;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(`${site}/pc/web_login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Origin": site,
          "Referer": `${site}/`
        },
        body
      });
      if (!res.ok) {
        throw new Error(`web_login HTTP ${res.status}`);
      }
      return res;
    } catch (err: any) {
      lastError = err;
      console.warn(`[Auth] web_login attempt ${attempt + 1} failed:`, err.message || err);
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
      }
    }
  }
  throw lastError;
}

/**
 * Handles the WebSocket login proxy logic.
 * Connects to Rain Classroom WSS, fetches qr tickets, and processes login success.
 */
export function handleAuthWebSocket(ws: any) {
  console.log("[Auth] Frontend client connected to Auth WebSocket");

  let targetWs: WebSocket | null = null;
  let isClosed = false;
  let loginHandled = false;

  // Cleanup helper
  const cleanup = () => {
    isClosed = true;
    if (targetWs) {
      try {
        console.log("[Auth] Closing connection to Rain Classroom WebSocket server");
        targetWs.close();
      } catch (err) {
        console.error("[Auth] Error closing Rain Classroom WebSocket:", err);
      }
      targetWs = null;
    }
  };

  try {
    // 1. Establish connection to the configured Rain Classroom WebSocket server
    const siteConfig = getConfigSync();
    const targetUrl = siteConfig.yuketangWsUrl;
    console.log(`[Auth] Connecting to Rain Classroom WSS at: ${targetUrl}`);
    targetWs = new WebSocket(targetUrl);

    targetWs.onopen = () => {
      if (isClosed) {
        cleanup();
        return;
      }
      console.log("[Auth] Connected to Rain Classroom WebSocket. Sending requestlogin payload.");
      const loginPayload = {
        op: "requestlogin",
        role: "web",
        version: 1.4,
        type: "qrcode",
        from: "web"
      };
      targetWs?.send(JSON.stringify(loginPayload));
    };

    targetWs.onmessage = async (event) => {
      if (isClosed) return;
      try {
        const payload = JSON.parse(event.data.toString());
        console.log(`[Auth] Received message from Rain Classroom WSS, op: ${payload.op}`);

        if (payload.op === "requestlogin") {
          const ticketUrl = payload.ticket;
          if (!ticketUrl) {
            console.error("[Auth] Request login message did not contain a ticket URL");
            ws.send(JSON.stringify({ type: "error", message: "Failed to obtain QR login ticket" }));
            return;
          }
          console.log(`[Auth] Fetching QR code image from ticket: ${ticketUrl}`);
          
          // Fetch QR code image bytes and convert to Base64
          const res = await fetch(ticketUrl);
          if (!res.ok) {
            throw new Error(`HTTP error fetching ticket: ${res.status}`);
          }
          const buffer = await res.arrayBuffer();
          const base64Image = Buffer.from(buffer).toString("base64");
          
          ws.send(JSON.stringify({
            type: "qr",
            image: `data:image/png;base64,${base64Image}`
          }));
        } else if (payload.op === "loginsuccess") {
          if (loginHandled) {
            console.log("[Auth] Ignoring duplicate loginsuccess message");
            return;
          }
          loginHandled = true;
          const userId = payload.UserID;
          const auth = payload.Auth;
          if (!userId || !auth) {
            console.error("[Auth] Login success message missing UserID or Auth token");
            ws.send(JSON.stringify({ type: "error", message: "Login failed: credentials missing in response" }));
            return;
          }
          console.log(`[Auth] Scan success! UserID: ${userId}. Performing web login handshake...`);
          
          // Perform web login POST request to get cookies (with retries)
          const loginRes = await postWebLogin(userId, auth);

          // Parse cookies from response headers
          const setCookies = loginRes.headers.getSetCookie();
          const cookies: Record<string, string> = {};
          for (const cookieStr of setCookies) {
            const [part] = cookieStr.split(";");
            const [key, val] = part.split("=");
            if (key && val) {
              cookies[key.trim()] = val.trim();
            }
          }

          const sessionid = cookies["sessionid"] || "";
          const csrftoken = cookies["csrftoken"] || "";
          
          if (!sessionid) {
            console.error("[Auth] Handshake response did not set sessionid cookie");
            ws.send(JSON.stringify({ type: "error", message: "Failed to retrieve session ID cookie" }));
            return;
          }

          console.log("[Auth] Successfully retrieved session cookies. Updating configuration...");
          await updateConfig({
            cookies: {
              sessionid,
              csrftoken,
              xtbz: cookies["xtbz"] || "ykt",
              university_id: cookies["university_id"] || "",
              platform_id: cookies["platform_id"] || "3",
              _cf_bm: cookies["_cf_bm"] || ""
            }
          });

          console.log("[Auth] Config updated. Sending success event to frontend client");
          ws.send(JSON.stringify({
            type: "success",
            sessionid
          }));
          cleanup();
        }
      } catch (err: any) {
        console.error("[Auth] Error processing message from Rain Classroom WS:", err);
        ws.send(JSON.stringify({ type: "error", message: `登录握手失败：${err.message || "未知错误"}。请点击二维码重试` }));
        cleanup();
      }
    };

    targetWs.onerror = (err) => {
      console.error("[Auth] Rain Classroom WebSocket error:", err);
      ws.send(JSON.stringify({ type: "error", message: "Rain Classroom connection error" }));
      cleanup();
    };

    targetWs.onclose = () => {
      console.log("[Auth] Rain Classroom WebSocket closed");
      if (!isClosed) {
        ws.send(JSON.stringify({ type: "error", message: "WebSocket connection closed by remote server" }));
        cleanup();
      }
    };

  } catch (err: any) {
    console.error("[Auth] Failed to initialize WebSocket proxy:", err);
    ws.send(JSON.stringify({ type: "error", message: "Failed to initialize login session" }));
    cleanup();
  }

  // Handle client close
  return {
    close() {
      console.log("[Auth] Frontend client disconnected");
      cleanup();
    }
  };
}

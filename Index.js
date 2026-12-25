// Mera AI: chatbot agent with its own API (no Anthropic / OpenAI key).
// Needs Node.js 18+ and Ollama (https://ollama.com).
//   Terminal chat:  node mera_ai.js
//   API server:     node mera_ai.js server
const http = require("http");
const readline = require("readline");

const OLLAMA_URL = "http://localhost:11434/api/chat";
const MODEL = "llama3.2";
const SYSTEM =
  "Your name is Mera AI. Reply in Roman Urdu. " +
  "Use a tool only when you need the current time or a calculation.";

// ---------- Tools ----------
// Chhota math parser (eval use nahi kiya, kyunke woh khatarnak hai)
function calculator({ expression }) {
  const text = String(expression).replace(/\s+/g, "");
  const tokens = text.match(/\d+(\.\d+)?|[-+*/()]/g) || [];
  if (tokens.join("") !== text) throw new Error("Sirf numbers aur + - * / ( ) allowed hain");
  let i = 0;

  function factor() {
    const t = tokens[i++];
    if (t === "-") return -factor();
    if (t === "(") {
      const value = sum();
      if (tokens[i++] !== ")") throw new Error("Bracket band nahi hua");
      return value;
    }
    const n = Number(t);
    if (Number.isNaN(n)) throw new Error("Ghalat expression");
    return n;
  }
  function product() {
    let value = factor();
    while (tokens[i] === "*" || tokens[i] === "/") {
      value = tokens[i++] === "*" ? value * factor() : value / factor();
    }
    return value;
  }
  function sum() {
    let value = product();
    while (tokens[i] === "+" || tokens[i] === "-") {
      value = tokens[i++] === "+" ? value + product() : value - product();
    }
    return value;
  }

  const result = sum();
  if (i !== tokens.length) throw new Error("Ghalat expression");
  return String(result);
}

function currentTime() {
  return new Date().toLocaleString("en-GB");
}

const TOOLS = { calculator, current_time: currentTime };

const schema = (name, description, params) => ({
  type: "function",
  function: {
    name,
    description,
    parameters: {
      type: "object",
      properties: Object.fromEntries(params.map((p) => [p, { type: "string" }])),
      required: params,
    },
  },
});

const TOOL_SCHEMAS = [
  schema("calculator", "Solve a math expression, e.g. 25*4+10", ["expression"]),
  schema("current_time", "Get the current date and time", []),
];

// ---------- Agent ----------
async function askModel(messages) {
  const res = await fetch(OLLAMA_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: MODEL, messages, tools: TOOL_SCHEMAS, stream: false }),
  });
  if (!res.ok) throw new Error(`Ollama error ${res.status}: ${await res.text()}`);
  return (await res.json()).message;
}

function runTool(call) {
  const { name, arguments: args } = call.function;
  try {
    return TOOLS[name](args || {});
  } catch (e) {
    return `Tool error: ${e.message}`;
  }
}

async function agent(history, userText) {
  history.push({ role: "user", content: userText });
  for (let step = 0; step < 5; step++) {
    const reply = await askModel([{ role: "system", content: SYSTEM }, ...history]);
    history.push(reply);
    if (!reply.tool_calls?.length) return reply.content;
    for (const call of reply.tool_calls) {
      history.push({ role: "tool", tool_name: call.function.name, content: runTool(call) });
    }
  }
  return "Maaf kijiye, jawab nahi ban saka.";
}

// ---------- Aapki apni API ----------
const sessions = new Map();

function startServer() {
  const send = (res, code, data) => {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(data));
  };

  http
    .createServer((req, res) => {
      if (req.method !== "POST" || req.url !== "/chat") {
        return send(res, 404, { error: "POST /chat use karein" });
      }
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (chunk) => {
        body += chunk;
        if (body.length > 100000) req.destroy();
      });
      req.on("end", async () => {
        let message, session;
        try {
          ({ message, session = "default" } = JSON.parse(body));
          if (typeof message !== "string") throw new Error();
        } catch {
          return send(res, 400, { error: 'Body: {"message": "..."}' });
        }
        if (!sessions.has(session)) sessions.set(session, []);
        try {
          send(res, 200, { reply: await agent(sessions.get(session), message) });
        } catch (e) {
          send(res, 500, { error: e.message });
        }
      });
    })
    .listen(8000, "127.0.0.1", () => console.log("Mera AI API: http://localhost:8000/chat"));
}

function startChat() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const history = [];
  console.log("Mera AI tayyar hai. Band karne ke liye 'exit' likhein.");
  const ask = () =>
    rl.question("Aap: ", async (line) => {
      const text = line.trim();
      if (text.toLowerCase() === "exit") return rl.close();
      if (text) {
        try {
          console.log("Mera AI:", await agent(history, text));
        } catch (e) {
          console.log("Error (kya Ollama chal raha hai?):", e.message);
        }
      }
      ask();
    });
  ask();
}

if (process.argv.includes("server")) startServer();
else startChat();

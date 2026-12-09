const NOTION_VERSION = "2022-06-28";

async function notionFetch(url, method, token, body) {
  const res = await fetch(url, {
    method,
    headers: {
      "Authorization": `Bearer ${token}`,
      "Notion-Version": NOTION_VERSION,
      "Content-Type": "application/json"
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.message || `Notion API error ${res.status}`);
  }
  return data;
}

export default async function handler(req, res) {
  if (req.method !== "POST" && req.method !== "PATCH") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.NOTION_TOKEN;
  if (!token) {
    return res.status(500).json({ error: "Falta NOTION_TOKEN en Vercel." });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const { notionPageId, decision, comentario } = body;
    if (!notionPageId) {
      return res.status(400).json({ error: "Falta notionPageId" });
    }

    let newStatus = "Cotizado";
    if (decision === "approved") newStatus = "Aprobado Cliente";
    else if (decision === "rejected") newStatus = "Por Cotizar";

    const props = {
      "Estatus": { status: { name: newStatus } },
      "Aprobado Cliente": { checkbox: decision === "approved" }
    };
    if (typeof comentario === "string") {
      props["Notas"] = {
        rich_text: comentario.trim() ? [{ text: { content: comentario.slice(0, 1900) } }] : []
      };
    }

    await notionFetch(`https://api.notion.com/v1/pages/${notionPageId}`, "PATCH", token, {
      properties: props
    });

    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

const NOTION_VERSION = "2022-06-28";
const APPROVALS_DB_ID = process.env.NOTION_APPROVALS_DB_ID || "4300a9757fca81719e8fd4e74fd0bba6";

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
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.NOTION_TOKEN;
  if (!token) {
    return res.status(500).json({ error: "Falta configurar la variable NOTION_TOKEN en Vercel." });
  }

  try {
    const payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const { projectPageId, clave, clientName, clientEmail, acceptedTerms, items = [] } = payload;

    let approvedCount = 0;
    let changesCount = 0;
    let rejectedCount = 0;
    let approvedSub = 0;

    for (const it of items) {
      if (it.decision === "approved") {
        approvedCount++;
        approvedSub += (Number(it.cant) || 0) * (Number(it.pu) || 0);
      } else if (it.decision === "changes") {
        changesCount++;
        approvedSub += (Number(it.cant) || 0) * (Number(it.pu) || 0);
      } else if (it.decision === "rejected") {
        rejectedCount++;
      }
    }

    const decisionText =
      rejectedCount === 0 && changesCount === 0
        ? "Aprobado Total"
        : approvedCount > 0
        ? "Aprobado con Cambios"
        : "Requiere Ajustes";

    const summary = `Aprobadas: ${approvedCount} | Con cambios: ${changesCount} | Rechazadas: ${rejectedCount} | Subtotal aprobado: $${approvedSub.toLocaleString("es-MX", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MXN`;

    // 1. Registrar en Aprobaciones de Clientes
    const approvalProps = {
      "Nombre del Cliente": { title: [{ text: { content: String(clientName || "Cliente") } }] },
      "Clave del Proyecto": { rich_text: [{ text: { content: String(clave || "") } }] },
      "Decisión": { select: { name: decisionText } },
      "Acepto Presupuesto y Observaciones": { checkbox: Boolean(acceptedTerms) },
      "Comentarios / Ajustes": { rich_text: [{ text: { content: summary } }] }
    };
    if (clientEmail) {
      approvalProps["Correo"] = { email: String(clientEmail) };
    }
    if (projectPageId) {
      approvalProps["Proyecto"] = { relation: [{ id: projectPageId }] };
    }

    await notionFetch("https://api.notion.com/v1/pages", "POST", token, {
      parent: { database_id: APPROVALS_DB_ID },
      properties: approvalProps
    });

    // 2. Actualizar partidas en Notion en lotes de 5
    const toUpdate = items.filter((it) => it.notionPageId && it.decision !== "pending");
    for (let i = 0; i < toUpdate.length; i += 5) {
      const batch = toUpdate.slice(i, i + 5);
      await Promise.all(
        batch.map(async (it) => {
          let newStatus = "Cotizado";
          if (it.decision === "approved") newStatus = "Aprobado Cliente";
          else if (it.decision === "rejected") newStatus = "Por Cotizar";

          const props = {
            "Estatus": { status: { name: newStatus } },
            "Aprobado Cliente": { checkbox: it.decision === "approved" }
          };
          if (it.comentario && it.comentario.trim()) {
            props["Notas"] = {
              rich_text: [{ text: { content: String(it.comentario).slice(0, 1900) } }]
            };
          }
          try {
            return await notionFetch(`https://api.notion.com/v1/pages/${it.notionPageId}`, "PATCH", token, {
              properties: props
            });
          } catch (e) {
            // Si aún no crean la columna "Aprobado Cliente" en Notion, reintentar sin ella
            if (String(e.message || "").includes("Aprobado Cliente")) {
              delete props["Aprobado Cliente"];
              return await notionFetch(`https://api.notion.com/v1/pages/${it.notionPageId}`, "PATCH", token, {
                properties: props
              });
            }
            throw e;
          }
        })
      );
    }

    // 3. Actualizar estado del proyecto en Proyectos FF&E
    if (projectPageId) {
      const projStatus = decisionText === "Aprobado Total" ? "En Compra" : "Aprobación Cliente";
      await notionFetch(`https://api.notion.com/v1/pages/${projectPageId}`, "PATCH", token, {
        properties: {
          "Estado": { status: { name: projStatus } }
        }
      });
    }

    return res.status(200).json({
      ok: true,
      timestamp: new Date().toISOString(),
      notion: {
        synced: true,
        updatedItems: toUpdate.length
      }
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

const NOTION_VERSION = "2022-06-28";
const PROJECTS_DB_ID = process.env.NOTION_PROJECTS_DB_ID || "4300a9757fca8111b949ed28c92e6eaf";
const ITEMS_DB_ID = process.env.NOTION_ITEMS_DB_ID || "4300a9757fca81d4b384c069180fb9a7";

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

const getText = (prop) => (prop?.rich_text || prop?.title || []).map(t => t.plain_text).join("");

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const token = process.env.NOTION_TOKEN;
  if (!token) {
    return res.status(500).json({ error: "Falta configurar la variable NOTION_TOKEN en Vercel." });
  }

  const clave = (req.query.clave || "CTRL Mob").trim();

  try {
    // 1. Buscar proyecto por Clave
    const projQuery = await notionFetch(
      `https://api.notion.com/v1/databases/${PROJECTS_DB_ID}/query`,
      "POST",
      token,
      {
        filter: {
          property: "Clave",
          rich_text: { equals: clave }
        },
        page_size: 1
      }
    );

    if (!projQuery.results || projQuery.results.length === 0) {
      return res.status(404).json({ error: `No se encontró el proyecto con clave "${clave}" en Notion.` });
    }

    const proj = projQuery.results[0];
    const pProps = proj.properties;

    // 2. Cargar todas las partidas del proyecto (paginación)
    let allRows = [];
    let cursor = undefined;
    do {
      const itemsQuery = await notionFetch(
        `https://api.notion.com/v1/databases/${ITEMS_DB_ID}/query`,
        "POST",
        token,
        {
          filter: {
            property: "Proyecto",
            relation: { contains: proj.id }
          },
          sorts: [{ property: "No.", direction: "ascending" }],
          start_cursor: cursor,
          page_size: 100
        }
      );
      allRows = allRows.concat(itemsQuery.results || []);
      cursor = itemsQuery.has_more ? itemsQuery.next_cursor : undefined;
    } while (cursor);

    const items = allRows.map((row) => {
      const pr = row.properties;
      const estatus = pr["Estatus"]?.status?.name || "Por Cotizar";
      let decision = "pending";
      if (estatus === "Aprobado Cliente" || estatus === "En Orden de Compra" || estatus === "Entregado / Instalado") {
        decision = "approved";
      }
      return {
        notionPageId: row.id,
        no: pr["No."]?.number ?? 0,
        clave: getText(pr["Clave"]),
        proveedor: pr["Proveedor"]?.select?.name || "",
        ubicacion: pr["Ubicación"]?.select?.name || "SIN UBICACIÓN",
        descripcion: getText(pr["Descripción"]),
        cant: pr["Cant."]?.number ?? 1,
        pu: pr["P.U."]?.number ?? 0,
        estatus,
        decision,
        comentario: getText(pr["Notas"])
      };
    });

    return res.status(200).json({
      projectPageId: proj.id,
      projectName: getText(pProps["Proyecto"]) || clave,
      clave,
      studio: "HOST Architecture & Design",
      address: "Gob Melchor Múzquiz 15, San Miguel Chapultepec, CDMX · +(55) 8663 3301",
      gestionPct: pProps["Gestion_Pct"]?.number ?? 0.1,
      montajePct: pProps["Montaje_Pct"]?.number ?? 0.1,
      ivaPct: pProps["IVA_Pct"]?.number ?? 0.16,
      items
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
}

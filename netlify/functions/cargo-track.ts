// Looks up a cargo tracking code in the Google Sheet Fsi keeps up to date.
//
// The Sheet is published to the web as CSV (File > Share > Publish to web) and
// its link is stored in CARGO_STATUS_SHEET_CSV_URL, so the link never reaches
// the browser. The Sheet holds only codes and statuses, no customer details,
// because a published Sheet is readable by anyone with its link.
//
// Columns (first row is the header): Tracking Code, Status, Note, Updated.
// Fsi can add a new row for every update: the last row for a code is the
// current status and the earlier ones become its history.

import type { Handler } from "@netlify/functions";
import { jsonResponse } from "../lib/terminal";

const TRACKING_CODE = /^FSI-CG-[A-Z0-9]{6}$/;

// A small CSV reader that handles quoted cells, commas and line breaks inside
// quotes, and "" as an escaped quote.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inQuotes) {
      if (character === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (character === '"') {
        inQuotes = false;
      } else {
        cell += character;
      }
    } else if (character === '"') {
      inQuotes = true;
    } else if (character === ",") {
      row.push(cell);
      cell = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export const handler: Handler = async (event) => {
  if (event.httpMethod !== "GET") {
    return jsonResponse(405, { error: "Method not allowed" });
  }

  const code = (event.queryStringParameters?.code ?? "").trim().toUpperCase();
  if (!TRACKING_CODE.test(code)) {
    return jsonResponse(400, { error: "That doesn't look like a cargo tracking code" });
  }

  const sheetUrl = process.env.CARGO_STATUS_SHEET_CSV_URL;
  if (!sheetUrl) {
    console.error("CARGO_STATUS_SHEET_CSV_URL is not set");
    return jsonResponse(503, { error: "Cargo tracking is unavailable right now. Please contact FSI Logistics." });
  }

  try {
    const response = await fetch(sheetUrl, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) {
      console.error(`Cargo Sheet fetch failed (${response.status})`);
      return jsonResponse(502, { error: "We couldn't load the latest status. Please try again shortly." });
    }

    const rows = parseCsv(await response.text());
    const header = (rows[0] ?? []).map((name) => name.trim().toLowerCase());
    const column = (name: string) => header.indexOf(name);
    const codeColumn = column("tracking code");
    const statusColumn = column("status");
    const noteColumn = column("note");
    const updatedColumn = column("updated");

    if (codeColumn === -1 || statusColumn === -1) {
      console.error("Cargo Sheet is missing the Tracking Code or Status column");
      return jsonResponse(502, { error: "We couldn't load the latest status. Please try again shortly." });
    }

    const updates = rows
      .slice(1)
      .filter((row) => (row[codeColumn] ?? "").trim().toUpperCase() === code)
      .map((row) => ({
        status: (row[statusColumn] ?? "").trim(),
        note: noteColumn === -1 ? "" : (row[noteColumn] ?? "").trim(),
        updated: updatedColumn === -1 ? "" : (row[updatedColumn] ?? "").trim(),
      }))
      .filter((update) => update.status.length > 0);

    if (updates.length === 0) {
      return jsonResponse(404, { error: "Not found" });
    }

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
      body: JSON.stringify({
        current: updates[updates.length - 1],
        history: updates.slice(0, -1).reverse(),
      }),
    };
  } catch (err) {
    console.error("Cargo Sheet lookup failed:", err);
    return jsonResponse(502, { error: "We couldn't load the latest status. Please try again shortly." });
  }
};

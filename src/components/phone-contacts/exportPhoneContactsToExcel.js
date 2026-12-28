import * as XLSX from "xlsx";

const RESULT_LABELS = {
  interested: "Zainteresowany",
  not_interested: "Niezainteresowany",
  no_answer: "Brak odpowiedzi",
  callback: "Do oddzwonienia",
  meeting_scheduled: "Spotkanie umówione",
  contract_signed: "Umowa podpisana",
  other: "Inny",
};

const safe = (v) => String(v || "").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "");

function addSheet(wb, rows, name) {
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ "": "" }]);
  if (rows.length) {
    ws["!cols"] = Object.keys(rows[0]).map((key) => ({
      wch: Math.min(45, Math.max(key.length + 2, ...rows.map((r) => String(r[key] ?? "").length + 2))),
    }));
    ws["!autofilter"] = {
      ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: Object.keys(rows[0]).length - 1 } }),
    };
  }
  XLSX.utils.book_append_sheet(wb, ws, name);
}

/**
 * Eksport kontaktów telefonicznych (arkuszy Google) dla wybranego doradcy / arkusza.
 * reportByKey: mapa contact_key → najnowszy raport (PhoneContactReport).
 */
export default function exportPhoneContactsToExcel(contacts, { reportByKey = {}, sheetLabel = "wszystkie arkusze", advisorLabel = "wszyscy doradcy", scopeLabel = "wszystkie" } = {}) {
  // Zbierz wszystkie pytania z wywiadu (interview_data) w kolejności wystąpienia,
  // żeby każda odpowiedź trafiła do osobnej kolumny.
  const interviewKeys = [];
  contacts.forEach((c) => {
    Object.keys(c.interview_data || {}).forEach((key) => {
      if (!interviewKeys.includes(key)) interviewKeys.push(key);
    });
  });

  const rows = contacts.map((c) => {
    const report = reportByKey[c.contact_key];
    const interview = c.interview_data || {};
    const interviewColumns = {};
    interviewKeys.forEach((key) => { interviewColumns[key] = interview[key] || ""; });
    return {
      "Arkusz": c.sheet || "",
      "Klient": c.client_name || "",
      "Telefon": c.phone || c.client_phone || "",
      "Adres": c.address || c.client_address || "",
      "Data kontaktu": c.contact_date || c.date || "",
      "Termin z arkusza": c.contact_calendar || "",
      "Doradca": c.assigned_user_name || "",
      "E-mail doradcy": c.assigned_user_email || "",
      "Grupa": c.assigned_group_name || "",
      "Status": c.status || "",
      "Agent": c.agent || "",
      "Komentarz": c.comments || "",
      ...interviewColumns,
      "Raport": report ? (RESULT_LABELS[report.result] || report.result || "") : "Brak raportu",
      "Data raportu": report?.contact_date || "",
      "Opis raportu": report?.description || "",
      "Kolejne kroki": report?.next_steps || "",
      "Zarchiwizowany": c.is_archived === true ? "TAK" : "",
    };
  });

  const perAdvisor = {};
  rows.forEach((r) => {
    const key = r["Doradca"] || "— nieprzypisany —";
    if (!perAdvisor[key]) perAdvisor[key] = { "Doradca": key, "E-mail doradcy": r["E-mail doradcy"] || "", "Liczba kontaktów": 0, "Z raportem": 0 };
    perAdvisor[key]["Liczba kontaktów"] += 1;
    if (r["Raport"] !== "Brak raportu") perAdvisor[key]["Z raportem"] += 1;
  });

  const summary = [
    { "Pozycja": "Arkusz", "Wartość": sheetLabel },
    { "Pozycja": "Doradca", "Wartość": advisorLabel },
    { "Pozycja": "Zakres", "Wartość": scopeLabel },
    { "Pozycja": "Kontakty", "Wartość": rows.length },
    { "Pozycja": "", "Wartość": "" },
  ];

  const wb = XLSX.utils.book_new();
  addSheet(wb, summary, "Podsumowanie");
  addSheet(wb, rows, "Kontakty");
  addSheet(wb, Object.values(perAdvisor).sort((a, b) => b["Liczba kontaktów"] - a["Liczba kontaktów"]), "Wg doradców");

  XLSX.writeFile(
    wb,
    `Kontakty_telefoniczne_${safe(sheetLabel) || "arkusze"}_${safe(advisorLabel) || "doradcy"}_${new Date().toISOString().split("T")[0]}.xlsx`,
    { compression: true }
  );
}
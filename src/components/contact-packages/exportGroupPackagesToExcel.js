import * as XLSX from "xlsx";

const STATUS_LABELS = {
  unassigned: "Nieprzypisany",
  assigned: "Przypisany",
  contacted: "Skontaktowany",
  interested: "Zainteresowany",
  not_interested: "Niezainteresowany",
  no_answer: "Brak odpowiedzi",
  wrong_number: "Błędny numer",
  callback: "Do ponownego kontaktu",
  meeting_scheduled: "Spotkanie umówione",
  offer_submitted: "Złożona oferta",
  contract_signed: "Umowa podpisana",
  withdrawn: "Odstąpienie",
  no_pv_install: "Brak instalacji PV",
  other_ph_contact: "Kontakt z inną strukturą",
};

const dateOnly = (v) => {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d)) return "";
  return d.toLocaleDateString("pl-PL");
};

const dateTime = (v) => {
  if (!v) return "";
  const d = new Date(v);
  if (isNaN(d)) return "";
  return `${d.toLocaleDateString("pl-PL")} ${d.toLocaleTimeString("pl-PL", { hour: "2-digit", minute: "2-digit" })}`;
};

function autoCols(rows) {
  if (!rows.length) return [];
  return Object.keys(rows[0]).map((k) => ({
    wch: Math.min(45, Math.max(k.length + 2, ...rows.map((r) => String(r[k] ?? "").length + 2))),
  }));
}

/**
 * Eksport wszystkich paczek kontaktów jednej grupy:
 * arkusz "Paczki" (podsumowanie) + arkusz "Kontakty" (wszystkie kontakty z handlowcami).
 */
export default function exportGroupPackagesToExcel(groupName, packages, leads, history = []) {
  const summaryRows = [];
  let sumTotal = 0;
  let sumAssigned = 0;
  let sumArchived = 0;

  packages.forEach((p) => {
    const pkgLeads = leads.filter((l) => l.package_id === p.id);
    const active = pkgLeads.filter((l) => l.is_archived !== true && l.is_duplicate !== true);
    const assigned = active.filter((l) => l.assigned_user_email).length;
    const archived = pkgLeads.filter((l) => l.is_archived === true).length;
    sumTotal += active.length;
    sumAssigned += assigned;
    sumArchived += archived;
    summaryRows.push({
      "Paczka": p.name || "",
      "Data utworzenia": dateOnly(p.created_date),
      "Kontakty": active.length,
      "Przypisane": assigned,
      "Nieprzypisane": active.length - assigned,
      "Zarchiwizowane": archived,
      "Status paczki": p.status === "archived" ? "zarchiwizowana" : "aktywna",
      "Utworzona przez": p.created_by_name || p.created_by_email || "",
    });
  });

  summaryRows.push({
    "Paczka": "RAZEM",
    "Data utworzenia": "",
    "Kontakty": sumTotal,
    "Przypisane": sumAssigned,
    "Nieprzypisane": sumTotal - sumAssigned,
    "Zarchiwizowane": sumArchived,
    "Status paczki": "",
    "Utworzona przez": "",
  });

  const packageNameById = new Map(packages.map((p) => [p.id, p.name || ""]));
  const contactRows = leads.map((l) => ({
    "Paczka": packageNameById.get(l.package_id) || "",
    "Klient": l.client_name || "",
    "Telefon": l.client_phone || "",
    "Kod pocztowy": l.postal_code || "",
    "Adres": l.client_address || "",
    "Handlowiec": l.assigned_user_name || "",
    "Email handlowca": l.assigned_user_email || "",
    "Status": STATUS_LABELS[l.status] || l.status || "",
    "Data kontaktu": dateOnly(l.contacted_at),
    "Notatka handlowca": l.contact_notes || "",
    "Notatka z importu": l.notes || "",
    "Archiwizowany": l.is_archived === true ? "TAK" : "",
    "Duplikat": l.is_duplicate === true ? "TAK" : "",
  }));

  // Pełna historia przypisań: każda zmiana handlowca (przypisanie / odpisanie)
  const leadById = new Map(leads.map((l) => [l.id, l]));

  const entries = history.map((h) => {
    const lead = leadById.get(h.lead_id) || {};
    return {
      ts: new Date(h.assigned_at || 0).getTime(),
      row: {
        "Data": dateTime(h.assigned_at),
        "Akcja": h.action === "unassigned" ? "Odpisanie" : "Przypisanie",
        "Handlowiec": h.assigned_user_name || h.assigned_user_email || "",
        "Email handlowca": h.assigned_user_email || "",
        "Poprzedni handlowiec": h.previous_user_name || h.previous_user_email || "",
        "Klient": h.client_name || lead.client_name || "",
        "Telefon": h.client_phone || lead.client_phone || "",
        "Paczka": h.package_name || packageNameById.get(h.package_id) || "",
        "Status kontaktu": STATUS_LABELS[lead.status] || lead.status || "",
        "Wykonał": h.performed_by_name || h.performed_by_email || "",
      },
    };
  });

  // Kontakty bez zapisanego wpisu historii (przypisane przed uruchomieniem rejestru) —
  // pokazujemy ich bieżące przypisanie z datą, żeby historia nie była pusta.
  const leadIdsWithHistory = new Set(history.map((h) => h.lead_id));
  leads
    .filter((l) => l.assigned_user_email && !leadIdsWithHistory.has(l.id))
    .forEach((l) => {
      entries.push({
        ts: new Date(l.assigned_at || 0).getTime(),
        row: {
          "Data": dateTime(l.assigned_at),
          "Akcja": "Przypisanie (stan bieżący)",
          "Handlowiec": l.assigned_user_name || l.assigned_user_email || "",
          "Email handlowca": l.assigned_user_email || "",
          "Poprzedni handlowiec": "",
          "Klient": l.client_name || "",
          "Telefon": l.client_phone || "",
          "Paczka": packageNameById.get(l.package_id) || "",
          "Status kontaktu": STATUS_LABELS[l.status] || l.status || "",
          "Wykonał": "",
        },
      });
    });

  const historyRows = entries.sort((a, b) => b.ts - a.ts).map((e) => e.row);

  const wb = XLSX.utils.book_new();

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows.length ? summaryRows : [{ "Paczka": "" }]);
  wsSummary["!cols"] = autoCols(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Paczki");

  const wsContacts = XLSX.utils.json_to_sheet(contactRows.length ? contactRows : [{ "Paczka": "" }]);
  wsContacts["!cols"] = autoCols(contactRows);
  XLSX.utils.book_append_sheet(wb, wsContacts, "Kontakty");

  const wsHistory = XLSX.utils.json_to_sheet(
    historyRows.length ? historyRows : [{ "Data": "Brak zapisanej historii zmian przypisań" }]
  );
  wsHistory["!cols"] = autoCols(historyRows);
  XLSX.utils.book_append_sheet(wb, wsHistory, "Historia przypisań");

  const safeName = (groupName || "grupa").replace(/[^\p{L}\p{N}]+/gu, "_");
  XLSX.writeFile(wb, `Paczki_${safeName}_${new Date().toISOString().split("T")[0]}.xlsx`);
}
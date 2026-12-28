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
export default function exportGroupPackagesToExcel(groupName, packages, leads) {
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

  const wb = XLSX.utils.book_new();

  const wsSummary = XLSX.utils.json_to_sheet(summaryRows.length ? summaryRows : [{ "Paczka": "" }]);
  wsSummary["!cols"] = autoCols(summaryRows);
  XLSX.utils.book_append_sheet(wb, wsSummary, "Paczki");

  const wsContacts = XLSX.utils.json_to_sheet(contactRows.length ? contactRows : [{ "Paczka": "" }]);
  wsContacts["!cols"] = autoCols(contactRows);
  XLSX.utils.book_append_sheet(wb, wsContacts, "Kontakty");

  const safeName = (groupName || "grupa").replace(/[^\p{L}\p{N}]+/gu, "_");
  XLSX.writeFile(wb, `Paczki_${safeName}_${new Date().toISOString().split("T")[0]}.xlsx`);
}
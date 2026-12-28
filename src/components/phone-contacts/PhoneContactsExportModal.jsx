import React, { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Download } from "lucide-react";
import exportPhoneContactsToExcel from "@/components/phone-contacts/exportPhoneContactsToExcel";

/**
 * Generator pliku Excel z kontaktów telefonicznych z arkuszy (np. OBI)
 * dla wybranego doradcy.
 */
export default function PhoneContactsExportModal({ open, onClose, contacts, reportByKey, salespeople }) {
  const [sheet, setSheet] = useState("all");
  const [advisor, setAdvisor] = useState("all");
  const [scope, setScope] = useState("all");

  const sheets = useMemo(
    () => [...new Set(contacts.map((c) => c.sheet).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pl")),
    [contacts]
  );

  const rows = useMemo(
    () =>
      contacts.filter((c) => {
        if (sheet !== "all" && c.sheet !== sheet) return false;
        if (advisor === "unassigned" ? !!c.assigned_user_email : advisor !== "all" && (c.assigned_user_email || "") !== advisor) return false;
        if (scope === "active" && c.is_archived === true) return false;
        if (scope === "archived" && c.is_archived !== true) return false;
        return true;
      }),
    [contacts, sheet, advisor, scope]
  );

  const sheetLabel = sheet === "all" ? "wszystkie arkusze" : sheet;
  const advisorLabel =
    advisor === "all"
      ? "wszyscy doradcy"
      : advisor === "unassigned"
      ? "nieprzypisane"
      : salespeople.find((u) => u.email === advisor)?.name || advisor;
  const scopeLabel = scope === "active" ? "aktywne" : scope === "archived" ? "zarchiwizowane" : "wszystkie";

  const handleExport = () => {
    exportPhoneContactsToExcel(rows, { reportByKey, sheetLabel, advisorLabel, scopeLabel });
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Eksport kontaktów telefonicznych</DialogTitle>
          <DialogDescription>
            Wybierz arkusz (np. OBI) i doradcę — plik Excel zawiera wszystkie kontakty z wyborem statusu raportu.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Arkusz</Label>
            <Select value={sheet} onValueChange={setSheet}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Wszystkie arkusze ({contacts.length})</SelectItem>
                {sheets.map((s) => (
                  <SelectItem key={s} value={s}>{s} ({contacts.filter((c) => c.sheet === s).length})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Doradca</Label>
            <Select value={advisor} onValueChange={setAdvisor}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Wszyscy doradcy</SelectItem>
                <SelectItem value="unassigned">Nieprzypisane</SelectItem>
                {salespeople.map((u) => (
                  <SelectItem key={u.email} value={u.email}>{u.name} ({u.email})</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Zakres</Label>
            <Select value={scope} onValueChange={setScope}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Wszystkie</SelectItem>
                <SelectItem value="active">Tylko aktywne</SelectItem>
                <SelectItem value="archived">Tylko zarchiwizowane</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-sm text-green-800">
            Do wygenerowania: <span className="font-semibold">{rows.length}</span> kontaktów
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={onClose}>Anuluj</Button>
            <Button onClick={handleExport} disabled={rows.length === 0} className="bg-green-600 hover:bg-green-700 text-white gap-2">
              <Download className="w-4 h-4" />
              Pobierz Excel
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
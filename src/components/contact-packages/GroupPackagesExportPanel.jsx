import React, { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { FileDown, X, Users } from "lucide-react";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import exportGroupPackagesToExcel from "@/components/contact-packages/exportGroupPackagesToExcel";
import { fetchAllEntityRecords } from "@/lib/fetchAllEntityRecords";

/**
 * Lista wszystkich grup z liczbą paczek i kontaktów oraz pobieraniem
 * osobnego pliku Excel dla każdej grupy.
 *
 * Kontakty pobieramy stronicowo (bez limitu jednego zapytania), żeby w pliku
 * znalazł się KAŻDY kontakt paczki — także przypisany do innego handlowca.
 */
export default function GroupPackagesExportPanel({ groups, packages, onClose }) {
  const [downloadingId, setDownloadingId] = useState(null);
  const [allLeads, setAllLeads] = useState(null);

  const packageIds = useMemo(() => [...new Set(packages.map((p) => p.id))], [packages]);
  const packageIdsKey = packageIds.join("|");

  const rows = useMemo(() => {
    return groups.map((group) => {
      const groupPackages = packages.filter((p) => p.group_id === group.id);
      const ids = new Set(groupPackages.map((p) => p.id));
      const groupLeads = allLeads ? allLeads.filter((l) => ids.has(l.package_id)) : [];
      const active = groupLeads.filter((l) => l.is_archived !== true && l.is_duplicate !== true);
      return {
        group,
        packages: groupPackages,
        leads: groupLeads,
        contacts: active.length,
        assigned: active.filter((l) => l.assigned_user_email).length,
      };
    });
  }, [groups, packages, allLeads]);

  const sortedRows = useMemo(() => {
    return [...rows].sort((a, b) => {
      if (allLeads) return b.contacts - a.contacts || (a.group.name || "").localeCompare(b.group.name || "", "pl");
      return (a.group.name || "").localeCompare(b.group.name || "", "pl");
    });
  }, [rows, allLeads]);

  useEffect(() => {
    let cancelled = false;
    if (packageIds.length === 0) {
      setAllLeads([]);
      return undefined;
    }
    setAllLeads(null);
    (async () => {
      try {
        const leads = await fetchAllEntityRecords(
          base44.entities.ContactLead,
          "-created_date",
          500,
          { package_id: { $in: packageIds } }
        );
        if (!cancelled) setAllLeads(leads);
      } catch {
        if (!cancelled) setAllLeads([]);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packageIdsKey]);

  const handleDownload = async (row) => {
    if (row.packages.length === 0) {
      toast.error(`Grupa ${row.group.name} nie ma żadnych paczek kontaktów`);
      return;
    }
    setDownloadingId(row.group.id);
    try {
      const ids = row.packages.map((p) => p.id);

      // Pełna lista kontaktów tej grupy — wszystkie, niezależnie od tego, komu są przypisane
      const leads = await fetchAllEntityRecords(
        base44.entities.ContactLead,
        "-created_date",
        500,
        { package_id: { $in: ids } }
      );

      // Pełna historia przypisań wszystkich paczek tej grupy
      let history = [];
      try {
        history = await fetchAllEntityRecords(
          base44.entities.ContactAssignmentHistory,
          "-created_date",
          500,
          { package_id: { $in: ids } }
        );
      } catch {
        history = [];
      }

      exportGroupPackagesToExcel(row.group.name, row.packages, leads, history);
      toast.success(`Wyeksportowano ${row.packages.length} paczek (${leads.length} kontaktów) grupy ${row.group.name}`);
    } catch {
      toast.error("Nie udało się wygenerować pliku");
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-gray-50 border-b border-gray-100">
        <div className="flex items-center gap-2">
          <Users className="w-4 h-4 text-green-600" />
          <span className="font-semibold text-gray-800 text-sm">Eksport paczek wg grup</span>
          <span className="text-xs text-gray-500">— pobierz osobny plik Excel dla każdej grupy</span>
        </div>
        <button onClick={onClose} className="p-1 rounded hover:bg-gray-200 text-gray-400 transition-colors">
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="divide-y divide-gray-50 max-h-[420px] overflow-y-auto">
        {sortedRows.map((row) => (
          <div key={row.group.id} className="flex items-center gap-3 px-4 py-2.5 hover:bg-gray-50 transition-colors">
            <div className="flex-1 min-w-0">
              <div className="text-sm font-medium text-gray-800 truncate">{row.group.name}</div>
              <div className="text-xs text-gray-500">
                {row.packages.length} paczek · {allLeads ? `${row.contacts} kontaktów · ${row.assigned} przypisanych` : "liczenie kontaktów..."}
              </div>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleDownload(row)}
              disabled={row.packages.length === 0 || downloadingId === row.group.id || allLeads === null}
              className="gap-1 shrink-0"
            >
              <FileDown className="w-3.5 h-3.5" />
              {downloadingId === row.group.id ? "Generowanie..." : "Excel"}
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
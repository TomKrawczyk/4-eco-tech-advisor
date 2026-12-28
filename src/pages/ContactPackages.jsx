import React, { useState, useMemo, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { base44 } from "@/api/base44Client";
import useCurrentUser from "@/components/shared/useCurrentUser";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { ShieldAlert, Package, Plus, Users, Upload, ChevronRight, Search, X, Pencil, Trash2, GitMerge, ArrowLeft, FileDown } from "lucide-react";
import AdvisorPackageCard from "@/components/contact-packages/AdvisorPackageCard";
import exportPackagesReport from "@/components/contact-packages/exportPackagesReport";
import exportGroupPackagesToExcel from "@/components/contact-packages/exportGroupPackagesToExcel";
import { fetchAllEntityRecords } from "@/lib/fetchAllEntityRecords";
import PackageImportModal from "@/components/contact-packages/PackageImportModal";
import MergePackagesModal from "@/components/contact-packages/MergePackagesModal";
import PackageDetailView from "@/components/contact-packages/PackageDetailView";
import AdvisorSummary from "@/components/contact-packages/AdvisorSummary";
import ScheduleMeetingModal from "@/components/contact-packages/ScheduleMeetingModal";
import LeadExtraData from "@/components/contact-packages/LeadExtraData";
import LeadNotesTimeline from "@/components/contact-packages/LeadNotesTimeline";
import LeadNotePreview from "@/components/contact-packages/LeadNotePreview";
import { isHiddenFromAdvisor } from "@/components/contact-packages/leadExpiry";

export default function ContactPackages() {
  const { currentUser, accessChecked } = useCurrentUser();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [selectedPackageId, setSelectedPackageId] = useState(null);
  const [editingPackage, setEditingPackage] = useState(null);
  const [deletingPackage, setDeletingPackage] = useState(null);
  const [showMerge, setShowMerge] = useState(false);

  const updatePackageMutation = useMutation({
    mutationFn: async ({ id, data, prevGroupId }) => {
      const groupChanged = prevGroupId !== undefined && data.group_id !== undefined && prevGroupId !== data.group_id;
      if (groupChanged) {
        // Zmiana grupy paczki: usuń tylko przypisania do handlowców — zachowaj statusy i notatki/komentarze
        await base44.entities.ContactLead.updateMany(
          { package_id: id },
          { $set: {
            group_id: data.group_id || "",
            assigned_user_email: "",
            assigned_user_name: "",
            assigned_at: "",
          }}
        );
      }
      return base44.entities.ContactPackage.update(id, {
        ...data,
        ...(groupChanged ? { assigned_count: 0 } : {}),
      });
    },
    onSuccess: (_res, variables) => {
      qc.invalidateQueries({ queryKey: ["contact-packages"] });
      qc.invalidateQueries({ queryKey: ["contact-package-leads"] });
      qc.invalidateQueries({ queryKey: ["my-leads"] });
      setEditingPackage(null);
      const groupChanged = variables.prevGroupId !== undefined && variables.data.group_id !== undefined && variables.prevGroupId !== variables.data.group_id;
      if (groupChanged) {
        toast.success("Grupa paczki zmieniona. Usunięto tylko przypisania do handlowców — statusy i notatki zachowane.");
      }
    },
  });

  const deletePackageMutation = useMutation({
    mutationFn: async (pkg) => {
      // Usuń leady paczki
      const leads = await base44.entities.ContactLead.filter({ package_id: pkg.id });
      await Promise.all(leads.map(l => base44.entities.ContactLead.delete(l.id)));
      await base44.entities.ContactPackage.delete(pkg.id);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contact-packages"] });
      setDeletingPackage(null);
    },
  });

  // Eksport raportu z paczek (przydziały, statusy, daty zmian)
  const [exportingReport, setExportingReport] = useState(false);
  const handleExportReport = async () => {
    if (!packages.length) return;
    setExportingReport(true);
    try {
      const allLeads = await fetchAllEntityRecords(base44.entities.ContactLead);
      const ids = new Set(packages.map(p => p.id));
      exportPackagesReport(packages, allLeads.filter(l => ids.has(l.package_id)));
      toast.success("Raport paczek wyeksportowany");
    } catch {
      toast.error("Nie udało się wygenerować raportu");
    } finally {
      setExportingReport(false);
    }
  };

  // Eksport wszystkich paczek wybranej grupy (podsumowanie + kontakty z handlowcami)
  const [exportGroupId, setExportGroupId] = useState("");
  const [exportingGroup, setExportingGroup] = useState(false);

  // Rola dostępu
  const isLeader = currentUser?.role === "group_leader" || currentUser?.role === "team_leader" || currentUser?.role === "admin" || currentUser?.role === "structure_director";
  const isAdvisor = currentUser?.role === "advisor";
  const canManage = isLeader || currentUser?.role === "admin";

  const isAdmin = currentUser?.role === "admin";
  const isDirector = currentUser?.role === "structure_director";
  const canEditPkg = isAdmin || isDirector;

  const { data: allGroups = [], isSuccess: groupsLoaded } = useQuery({
    queryKey: ["groups-for-packages"],
    queryFn: () => base44.entities.Group.list(),
    enabled: !!currentUser,
  });

  const { data: packages = [], isLoading } = useQuery({
    queryKey: ["contact-packages", currentUser?.email, isAdmin],
    queryFn: async () => {
      if (isAdmin) return base44.entities.ContactPackage.list();

      // Dyrektor struktury widzi paczki, które sam utworzył, te przypisane do niego
      // oraz wszystkie paczki grup, którymi zarządza
      if (isDirector) {
        const all = await base44.entities.ContactPackage.list();
        const managed = new Set(currentUser.managedGroupIds || []);
        return all.filter(p => {
          const assignedEmails = p.assigned_user_emails?.length
            ? p.assigned_user_emails
            : (p.assigned_user_email ? [p.assigned_user_email] : []);
          return p.created_by_email === currentUser.email
            || assignedEmails.includes(currentUser.email)
            || (p.group_id && managed.has(p.group_id));
        });
      }

      // Zbierz wszystkie groupId gdzie user jest liderem (przez group_leader_ids lub group_id w AllowedUser)
      const myGroupIds = new Set();

      // Dodaj groupId z AllowedUser (bezpośrednie przypisanie)
      if (currentUser.groupId) myGroupIds.add(currentUser.groupId);

      // Dodaj wszystkie grupy, w których user jest wymieniony w group_leader_ids
      for (const g of allGroups) {
        const leaderIds = g.data?.group_leader_ids || g.group_leader_ids || [];
        const legacyId = g.data?.group_leader_id || g.group_leader_id;
        if (
          leaderIds.includes(currentUser.allowedUserId) ||
          leaderIds.includes(currentUser.email) ||
          legacyId === currentUser.allowedUserId ||
          legacyId === currentUser.email
        ) {
          myGroupIds.add(g.id);
        }
      }

      const allPkgs = await base44.entities.ContactPackage.list();
      return allPkgs.filter(p => {
        if (myGroupIds.has(p.group_id)) return true;
        // Paczka prywatna, do której lider został przypisany bezpośrednio
        const assignedEmails = p.assigned_user_emails?.length
          ? p.assigned_user_emails
          : (p.assigned_user_email ? [p.assigned_user_email] : []);
        return assignedEmails.includes(currentUser.email);
      });
    },
    enabled: !!currentUser && (isAdmin || (groupsLoaded && allGroups.length >= 0)),
  });

  const packageIdsKey = useMemo(() => packages.map(p => p.id).sort().join("|"), [packages]);
  const packageIds = useMemo(() => new Set(packages.map(p => p.id)), [packages]);

  const { data: packageLeads = [] } = useQuery({
    queryKey: ["contact-package-leads", packageIdsKey],
    queryFn: async () => {
      // Pobierz tylko leady z widocznych paczek — zamiast całej bazy (limit pamięci na telefonach)
      const ids = [...packageIds];
      if (ids.length === 0) return [];
      return base44.entities.ContactLead.filter({ package_id: { $in: ids } });
    },
    enabled: !!currentUser && !isAdvisor && packages.length > 0,
  });

  const packageStats = useMemo(() => {
    const stats = {};
    packages.forEach(p => {
      stats[p.id] = { total: 0, assigned: 0 };
    });
    packageLeads.forEach(lead => {
      if (!stats[lead.package_id]) return;
      if (lead.is_duplicate === true || lead.is_archived === true) return;
      stats[lead.package_id].total += 1;
      if (lead.assigned_user_email) stats[lead.package_id].assigned += 1;
    });
    return stats;
  }, [packages, packageLeads]);

  const handleExportGroup = () => {
    const group = allGroups.find(g => g.id === exportGroupId);
    if (!group) return;
    const groupPackages = packages.filter(p => p.group_id === exportGroupId);
    if (groupPackages.length === 0) {
      toast.error("Ta grupa nie ma żadnych paczek kontaktów");
      return;
    }
    setExportingGroup(true);
    try {
      const ids = new Set(groupPackages.map(p => p.id));
      exportGroupPackagesToExcel(group.name, groupPackages, packageLeads.filter(l => ids.has(l.package_id)));
      toast.success(`Wyeksportowano ${groupPackages.length} paczek grupy ${group.name}`);
    } catch {
      toast.error("Nie udało się wygenerować pliku");
    } finally {
      setExportingGroup(false);
    }
  };

  const { data: myLeads = [] } = useQuery({
    queryKey: ["my-leads", currentUser?.email],
    queryFn: () => base44.entities.ContactLead.filter({ assigned_user_email: currentUser.email }),
    enabled: !!currentUser?.email && (isAdvisor || isLeader),
    staleTime: 0,
    refetchOnMount: "always",
  });

  const [showMine, setShowMine] = useState(false);
  const myActiveLeads = useMemo(() => myLeads.filter(l => !isHiddenFromAdvisor(l) && l.is_archived !== true), [myLeads]);

  if (!accessChecked) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="w-8 h-8 border-4 border-green-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!isLeader && !isAdvisor) {
    return (
      <div className="flex items-center justify-center min-h-[50vh]">
        <div className="text-center">
          <ShieldAlert className="w-12 h-12 text-red-400 mx-auto mb-3" />
          <p className="text-gray-600">Brak dostępu do tej sekcji.</p>
        </div>
      </div>
    );
  }

  // Widok handlowca — tylko jego kontakty
  if (isAdvisor) {
    return <AdvisorView leads={myLeads} currentUser={currentUser} qc={qc} />;
  }

  // Jeśli wybraliśmy paczkę — widok szczegółowy
  const selectedPackage = selectedPackageId ? packages.find(p => p.id === selectedPackageId) : null;
  if (selectedPackageId) {
    if (!selectedPackage) {
      // Paczka jeszcze się ładuje lub nie istnieje
      return (
        <div className="flex items-center justify-center py-16">
          <div className="w-8 h-8 border-4 border-green-500 border-t-transparent rounded-full animate-spin" />
        </div>
      );
    }
    return (
      <PackageDetailView
        pkg={selectedPackage}
        currentUser={currentUser}
        onBack={() => setSelectedPackageId(null)}
        onPackageUpdated={() => qc.invalidateQueries({ queryKey: ["contact-packages"] })}
        onExportAll={canManage ? handleExportReport : null}
        exportingAll={exportingReport}
      />
    );
  }

  const filtered = packages.filter(p =>
    p.name?.toLowerCase().includes(search.toLowerCase())
  );

  // Lider / team lider / dyrektor, któremu przypisano kontakty, widzi je jak doradca
  if (showMine) {
    return (
      <div className="space-y-4">
        <Button variant="outline" size="sm" onClick={() => setShowMine(false)}>← Wróć do paczek</Button>
        <AdvisorView leads={myLeads} currentUser={currentUser} qc={qc} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {currentUser?.role !== "admin" && (
        <button
          onClick={() => setShowMine(true)}
          className="w-full text-left bg-green-600 text-white rounded-xl px-4 py-3 hover:bg-green-700 transition-colors shadow-sm"
        >
          <span className="font-semibold">Moje kontakty ({myActiveLeads.length})</span>
          <span className="block text-xs text-green-100">Kontakty przypisane do Ciebie — kliknij, aby je obdzwonić</span>
        </button>
      )}
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Paczki kontaktów</h1>
          <p className="text-sm text-gray-500 mt-0.5">Importuj kontakty z Excela i przydzielaj handlowcom</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {canManage && (
            <Button
              onClick={() => setShowImport(true)}
              className="bg-green-600 hover:bg-green-700 text-white gap-2"
            >
              <Upload className="w-4 h-4" />
              Importuj paczkę
            </Button>
          )}
          {canManage && packages.length > 0 && (
            <Button
              variant="outline"
              onClick={handleExportReport}
              disabled={exportingReport}
              className="gap-2"
            >
              <FileDown className="w-4 h-4" />
              {exportingReport ? "Generowanie..." : "Eksport raportu"}
            </Button>
          )}
          {canManage && allGroups.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={exportGroupId}
                onChange={e => setExportGroupId(e.target.value)}
                className="h-9 rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-green-200"
              >
                <option value="">Wybierz grupę…</option>
                {allGroups.map(g => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <Button
                variant="outline"
                onClick={handleExportGroup}
                disabled={exportingGroup || !exportGroupId}
                className="gap-2"
                title="Podsumowanie paczek grupy + wszystkie kontakty z handlowcami"
              >
                <FileDown className="w-4 h-4" />
                {exportingGroup ? "Generowanie..." : "Eksport grupy"}
              </Button>
            </div>
          )}
          {canManage && packages.length >= 2 && (
            <Button
              variant="outline"
              onClick={() => setShowMerge(true)}
              className="gap-2"
            >
              <GitMerge className="w-4 h-4" />
              Scal paczki
            </Button>
          )}
        </div>
      </div>

      {/* Podsumowanie przypisań handlowców */}
      <AdvisorSummary leads={packageLeads} />

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        <Input
          placeholder="Szukaj paczki..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          className="pl-9"
        />
      </div>

      {/* Packages grid */}
      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-8 h-8 border-4 border-green-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-16 text-gray-500">
          <Package className="w-12 h-12 mx-auto mb-3 text-gray-300" />
          <p className="font-medium">Brak paczek kontaktów</p>
          <p className="text-sm mt-1">Zaimportuj pierwszą paczkę z pliku Excel</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map(pkg => (
            <PackageCard
              key={pkg.id}
              pkg={pkg}
              stats={packageStats[pkg.id]}
              isAdmin={canEditPkg}
              onClick={() => setSelectedPackageId(pkg.id)}
              onEdit={canEditPkg ? (e) => { e.stopPropagation(); setEditingPackage(pkg); } : null}
              onDelete={canEditPkg ? (e) => { e.stopPropagation(); setDeletingPackage(pkg); } : null}
            />
          ))}
        </div>
      )}

      {showImport && (
        <PackageImportModal
          currentUser={currentUser}
          allGroups={allGroups}
          onClose={() => setShowImport(false)}
          onSuccess={() => {
            setShowImport(false);
            qc.invalidateQueries({ queryKey: ["contact-packages"] });
          }}
        />
      )}

      {showMerge && (
        <MergePackagesModal
          packages={packages}
          stats={packageStats}
          currentUser={currentUser}
          onClose={() => setShowMerge(false)}
        />
      )}

      {/* Modal edycji paczki */}
      {editingPackage && (
        <EditPackageModal
          pkg={editingPackage}
          allGroups={allGroups}
          onClose={() => setEditingPackage(null)}
          onSave={(data) => updatePackageMutation.mutate({ id: editingPackage.id, data, prevGroupId: editingPackage.group_id })}
          saving={updatePackageMutation.isPending}
        />
      )}

      {/* Modal potwierdzenia usunięcia */}
      {deletingPackage && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-2">Usuń paczkę</h3>
            <p className="text-sm text-gray-600 mb-1">
              Czy na pewno chcesz usunąć paczkę <strong>{deletingPackage.name}</strong>?
            </p>
            <p className="text-xs text-red-500 mb-6">Zostaną usunięte wszystkie kontakty w tej paczce ({deletingPackage.total_count || 0} szt.).</p>
            <div className="flex gap-3 justify-end">
              <Button variant="outline" onClick={() => setDeletingPackage(null)}>Anuluj</Button>
              <Button
                className="bg-red-600 hover:bg-red-700 text-white"
                onClick={() => deletePackageMutation.mutate(deletingPackage)}
                disabled={deletePackageMutation.isPending}
              >
                {deletePackageMutation.isPending ? "Usuwanie..." : "Usuń"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function EditPackageModal({ pkg, allGroups, onClose, onSave, saving }) {
  const [name, setName] = useState(pkg.name || "");
  const [description, setDescription] = useState(pkg.description || "");
  const [groupId, setGroupId] = useState(pkg.group_id || "");

  const handleSave = () => {
    const g = allGroups.find(g => g.id === groupId);
    onSave({
      name,
      description,
      group_id: groupId || "",
      group_name: g?.name || "",
    });
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6">
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-lg font-bold text-gray-900">Edytuj paczkę</h3>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-gray-100">
            <X className="w-5 h-5 text-gray-500" />
          </button>
        </div>
        <div className="space-y-4">
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Nazwa paczki *</label>
            <Input value={name} onChange={e => setName(e.target.value)} placeholder="Nazwa paczki" />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Opis</label>
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              rows={2}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm w-full resize-none focus:outline-none focus:ring-2 focus:ring-green-200"
              placeholder="Opcjonalny opis..."
            />
          </div>
          <div>
            <label className="text-xs font-medium text-gray-600 block mb-1">Grupa</label>
            <select
              value={groupId}
              onChange={e => setGroupId(e.target.value)}
              className="border border-gray-200 rounded-lg px-3 py-2 text-sm w-full bg-white focus:outline-none focus:ring-2 focus:ring-green-200"
            >
              <option value="">— brak grupy —</option>
              {allGroups.map(g => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex gap-3 justify-end mt-6">
          <Button variant="outline" onClick={onClose}>Anuluj</Button>
          <Button
            className="bg-green-600 hover:bg-green-700 text-white"
            onClick={handleSave}
            disabled={!name || saving}
          >
            {saving ? "Zapisywanie..." : "Zapisz"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PackageCard({ pkg, stats, onClick, isAdmin, onEdit, onDelete }) {
  const assigned = stats?.assigned ?? pkg.assigned_count ?? 0;
  const total = stats?.total ?? pkg.total_count ?? 0;
  const pct = total > 0 ? Math.round((assigned / total) * 100) : 0;

  return (
    <div className="relative bg-white border border-gray-200 rounded-xl p-4 hover:border-green-300 hover:shadow-md transition-all group">
      {/* Admin actions */}
      {isAdmin && (
        <div className="absolute top-3 right-3 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity z-10">
          <button
            onClick={onEdit}
            className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-blue-50 hover:border-blue-300 text-gray-400 hover:text-blue-600 transition-colors shadow-sm"
            title="Edytuj"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={onDelete}
            className="p-1.5 rounded-lg bg-white border border-gray-200 hover:bg-red-50 hover:border-red-300 text-gray-400 hover:text-red-600 transition-colors shadow-sm"
            title="Usuń"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
      <button onClick={onClick} className="text-left w-full">
        <div className="flex items-start justify-between mb-3">
          <div className="w-10 h-10 rounded-lg bg-green-50 flex items-center justify-center">
            <Package className="w-5 h-5 text-green-600" />
          </div>
          <Badge variant={pkg.status === "archived" ? "secondary" : "outline"} className="text-xs">
            {pkg.status === "archived" ? "Archiwum" : "Aktywna"}
          </Badge>
        </div>
        <h3 className="font-semibold text-gray-900 mb-1 group-hover:text-green-700 transition-colors pr-12">{pkg.name}</h3>
        {pkg.description && <p className="text-xs text-gray-500 mb-3 line-clamp-2">{pkg.description}</p>}
        {pkg.group_name && <p className="text-xs text-green-600 mb-2 font-medium">{pkg.group_name}</p>}
        {pkg.is_private && (
          <p className="text-xs text-purple-600 mb-2 font-medium">🔒 Prywatna — {pkg.assigned_user_name || pkg.assigned_user_email}</p>
        )}
        <div className="flex items-center justify-between text-xs text-gray-500 mb-2">
          <span className="flex items-center gap-1"><Users className="w-3 h-3" />{total} kontaktów</span>
          <span>{pct}% przypisanych</span>
        </div>
        <div className="w-full bg-gray-100 rounded-full h-1.5">
          <div
            className="bg-green-500 h-1.5 rounded-full transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>
        <div className="flex items-center justify-between mt-3">
          <span className="text-xs text-gray-400">
            {new Date(pkg.created_date).toLocaleDateString("pl-PL")}
          </span>
          <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-green-600 transition-colors" />
        </div>
      </button>
    </div>
  );
}

function AdvisorView({ leads: allLeads, currentUser, qc }) {
  // Kontakty wygasłe (niezainteresowany/błędny numer po 48h, brak odpowiedzi po 5 dniach)
  // są ukrywane handlowcowi — widzi je tylko administrator.
  const leads = useMemo(() => {
    const now = Date.now();
    return allLeads.filter(l => !isHiddenFromAdvisor(l, now));
  }, [allLeads]);

  // Mapowanie package_id -> nazwa paczki (baza/źródło kontaktu) do wyświetlenia handlowcowi
  const packageIds = useMemo(
    () => [...new Set(allLeads.map(l => l.package_id).filter(Boolean))],
    [allLeads]
  );
  const { data: myPackages = [] } = useQuery({
    queryKey: ["my-packages", packageIds.join("|")],
    queryFn: () => base44.entities.ContactPackage.filter({ id: { $in: packageIds } }),
    enabled: packageIds.length > 0,
  });
  const packageMap = useMemo(() => {
    const m = {};
    myPackages.forEach(p => { m[p.id] = p.name; });
    return m;
  }, [myPackages]);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [archiveTab, setArchiveTab] = useState("active");
  const [sortBy, setSortBy] = useState("default");
  // null = lista paczek, "all" = wszystkie kontakty, id = konkretna paczka
  const [pkgId, setPkgId] = useState(null);

  const statusLabels = {
    unassigned: "Nieprzypisany",
    assigned: "Przypisany",
    contacted: "Skontaktowany",
    interested: "Zainteresowany",
    not_interested: "Niezainteresowany",
    no_answer: "Brak odpowiedzi",
    wrong_number: "Błędny numer",
    callback: "Do ponownego kontaktu",
    meeting_scheduled: "Spotkanie umówione",
    contract_signed: "Umowa podpisana",
    withdrawn: "Odstąpienie",
    no_pv_install: "Brak instalacji PV",
    other_ph_contact: "Kontakt z inną strukturą",
  };

  const statusColors = {
    assigned: "bg-blue-50 text-blue-700",
    contacted: "bg-yellow-50 text-yellow-700",
    interested: "bg-green-50 text-green-700",
    not_interested: "bg-red-50 text-red-700",
    no_answer: "bg-gray-50 text-gray-600",
    wrong_number: "bg-rose-50 text-rose-700",
    callback: "bg-purple-50 text-purple-700",
    meeting_scheduled: "bg-purple-50 text-purple-700",
    contract_signed: "bg-emerald-100 text-emerald-800",
    withdrawn: "bg-stone-100 text-stone-700",
    no_pv_install: "bg-slate-200 text-slate-800",
    other_ph_contact: "bg-cyan-50 text-cyan-700",
  };

  const scopedLeads = useMemo(
    () => (!pkgId || pkgId === "all") ? leads : leads.filter(l => l.package_id === pkgId),
    [leads, pkgId]
  );

  const filtered = scopedLeads.filter(l => {
    const matchSearch = l.client_name?.toLowerCase().includes(search.toLowerCase()) ||
      l.client_phone?.includes(search);
    const matchStatus = statusFilter === "all" || l.status === statusFilter;
    const matchArchive = archiveTab === "archived" ? l.is_archived === true : l.is_archived !== true;
    return matchSearch && matchStatus && matchArchive;
  }).sort((a, b) => {
    if (sortBy === "postal_asc") return (a.postal_code || "").localeCompare(b.postal_code || "", "pl");
    if (sortBy === "postal_desc") return (b.postal_code || "").localeCompare(a.postal_code || "", "pl");
    return 0;
  });

  const archiveCounts = useMemo(() => ({
    active: scopedLeads.filter(l => l.is_archived !== true).length,
    archived: scopedLeads.filter(l => l.is_archived === true).length,
  }), [scopedLeads]);

  const archiveLead = useMutation({
    mutationFn: ({ lead, archived }) => base44.entities.ContactLead.update(lead.id, archived ? {
      is_archived: true,
      archived_at: new Date().toISOString(),
      archived_by_email: currentUser.email,
      archived_by_name: currentUser.displayName || currentUser.full_name || currentUser.email,
    } : {
      is_archived: false,
      archived_at: "",
      archived_by_email: "",
      archived_by_name: "",
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-leads"] }),
  });

  const updateStatus = useMutation({
    mutationFn: ({ id, status, notes }) =>
      base44.entities.ContactLead.update(id, {
        status,
        contact_notes: notes,
        contacted_at: new Date().toISOString(),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["my-leads"] }),
  });

  const activeLeadCount = leads.filter(l => l.is_archived !== true).length;

  // Paczki, z których handlowiec ma przypisane kontakty
  const packageCards = useMemo(() => {
    const groups = new Map();
    leads.forEach(l => {
      if (!l.package_id || l.is_archived === true) return;
      const entry = groups.get(l.package_id) || { total: 0, handled: 0 };
      entry.total += 1;
      if (l.status && l.status !== "assigned" && l.status !== "unassigned") entry.handled += 1;
      groups.set(l.package_id, entry);
    });
    return [...groups.entries()]
      .map(([id, stats]) => ({
        pkg: myPackages.find(p => p.id === id) || { id, name: "Paczka kontaktów" },
        total: stats.total,
        handled: stats.handled,
      }))
      .sort((a, b) => (b.pkg.created_date || "").localeCompare(a.pkg.created_date || ""));
  }, [leads, myPackages]);

  if (!pkgId) {
    return (
      <div className="space-y-6">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Moje paczki</h1>
            <p className="text-sm text-gray-500 mt-0.5">Wybierz paczkę, aby pobrać z niej kontakty</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => setPkgId("all")}>
            Wszystkie kontakty ({activeLeadCount})
          </Button>
        </div>

        {packageCards.length === 0 ? (
          <div className="text-center py-16 text-gray-400">
            <Users className="w-12 h-12 mx-auto mb-3 text-gray-200" />
            <p>Brak przydzielonych kontaktów</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {packageCards.map(({ pkg, total, handled }) => (
              <AdvisorPackageCard
                key={pkg.id}
                pkg={pkg}
                total={total}
                handled={handled}
                onClick={() => setPkgId(pkg.id)}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  const activePackage = pkgId === "all" ? null : myPackages.find(p => p.id === pkgId);

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Button variant="outline" size="sm" onClick={() => setPkgId(null)} className="gap-1">
          <ArrowLeft className="w-4 h-4" /> Paczki
        </Button>
        <h1 className="text-2xl font-bold text-gray-900">
          {pkgId === "all" ? "Wszystkie kontakty" : (activePackage?.name || "Paczka kontaktów")}
        </h1>
        <p className="text-sm text-gray-500">
          {pkgId === "all" ? "Wszystkie przypisane do Ciebie kontakty" : "Przypisane do Ciebie kontakty z tej paczki"}
        </p>
      </div>

      <div className="flex gap-2 flex-wrap">
        <Button
          size="sm"
          variant={archiveTab === "active" ? "default" : "outline"}
          onClick={() => setArchiveTab("active")}
          className={archiveTab === "active" ? "bg-green-600 hover:bg-green-700 text-white" : ""}
        >
          Aktywne ({archiveCounts.active})
        </Button>
        <Button
          size="sm"
          variant={archiveTab === "archived" ? "default" : "outline"}
          onClick={() => setArchiveTab("archived")}
          className={archiveTab === "archived" ? "bg-gray-700 hover:bg-gray-800 text-white" : ""}
        >
          Zarchiwizowane ({archiveCounts.archived})
        </Button>
      </div>

      <div className="flex gap-2 flex-wrap">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <Input placeholder="Szukaj..." value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
        </div>
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="all">Wszystkie statusy</option>
          {Object.entries(statusLabels).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
        <select
          value={sortBy}
          onChange={e => setSortBy(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="default">Sortowanie domyślne</option>
          <option value="postal_asc">Kod pocztowy rosnąco</option>
          <option value="postal_desc">Kod pocztowy malejąco</option>
        </select>
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-16 text-gray-400">
          <Users className="w-12 h-12 mx-auto mb-3 text-gray-200" />
          <p>Brak przydzielonych kontaktów</p>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map(lead => (
            <LeadRow
              key={lead.id}
              lead={lead}
              packageName={pkgId === "all" ? packageMap[lead.package_id] : undefined}
              statusLabels={statusLabels}
              statusColors={statusColors}
              currentUser={currentUser}
              onUpdateStatus={(status, notes) => updateStatus.mutate({ id: lead.id, status, notes })}
              onMeetingScheduled={() => qc.invalidateQueries({ queryKey: ["my-leads"] })}
              onArchive={(archived) => archiveLead.mutate({ lead, archived })}
              archiveTab={archiveTab}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function LeadRow({ lead, packageName, statusLabels, statusColors, currentUser, onUpdateStatus, onMeetingScheduled, onArchive, archiveTab }) {
  const [expanded, setExpanded] = useState(false);
  const [notes, setNotes] = useState(lead.contact_notes || "");
  const [status, setStatus] = useState(lead.status);
  const [showMeetingModal, setShowMeetingModal] = useState(false);

  const handleStatusChange = (newStatus) => {
    setStatus(newStatus);
    if (newStatus === "meeting_scheduled") {
      setShowMeetingModal(true);
    }
  };

  const handleSave = () => {
    if (status === "meeting_scheduled") {
      setShowMeetingModal(true);
    } else {
      onUpdateStatus(status, notes);
    }
  };

  return (
    <>
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <button
          className="w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-gray-50 transition-colors"
          onClick={() => setExpanded(e => !e)}
        >
          <div className="flex-1 min-w-0">
            <div className="font-medium text-gray-900">{lead.client_name}</div>
            <div className="text-sm text-gray-500 truncate">{lead.client_phone} {lead.postal_code && `· ${lead.postal_code}`} {lead.client_address && `· ${lead.client_address}`}</div>
            {packageName && (
              <div className="text-xs text-blue-600 truncate mt-0.5">
                <span className="inline-block bg-blue-50 border border-blue-100 rounded px-1.5 py-0.5 font-medium">Baza: {packageName}</span>
              </div>
            )}
          </div>
          <span className={`text-xs px-2 py-1 rounded-full font-medium shrink-0 ${statusColors[lead.status] || "bg-gray-50 text-gray-600"}`}>
            {statusLabels[lead.status] || lead.status}
          </span>
          <ChevronRight className={`w-4 h-4 text-gray-400 transition-transform shrink-0 ${expanded ? "rotate-90" : ""}`} />
        </button>
        {!expanded && (
          <div className="px-4 pb-2.5">
            <LeadNotePreview leadId={lead.id} />
          </div>
        )}
        {expanded && (
          <div className="px-4 pb-4 border-t border-gray-100 pt-3 space-y-3">
            {lead.notes && <p className="text-sm text-gray-600 bg-gray-50 rounded-lg p-2">{lead.notes}</p>}
            <LeadExtraData lead={lead} />
            <LeadNotesTimeline lead={lead} currentUser={currentUser} />
            <div>
              <label className="text-xs font-medium text-gray-500 block mb-1">Status kontaktu</label>
              <select
                value={status}
                onChange={e => handleStatusChange(e.target.value)}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white w-full"
              >
                {Object.entries(statusLabels).filter(([v]) => v !== "unassigned" && v !== "assigned").map(([v, l]) => (
                  <option key={v} value={v}>{l}</option>
                ))}
              </select>
              {status === "meeting_scheduled" && (
                <p className="text-xs text-purple-600 mt-1">Kliknij "Zapisz" aby wybrać datę spotkania i dodać do kalendarza.</p>
              )}
            </div>
            <div>
              <label className="text-xs font-medium text-gray-500 block mb-1">Notatki</label>
              <textarea
                value={notes}
                onChange={e => setNotes(e.target.value)}
                rows={2}
                className="border border-gray-200 rounded-lg px-3 py-2 text-sm w-full resize-none focus:outline-none focus:ring-2 focus:ring-green-200"
                placeholder="Notatki z rozmowy..."
              />
            </div>
            <div className="flex gap-2 flex-wrap">
              {archiveTab === "active" && (
                <Button size="sm" onClick={handleSave} className="bg-green-600 hover:bg-green-700 text-white">
                  Zapisz
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => onArchive(archiveTab === "active")}
                className={archiveTab === "active" ? "text-gray-700" : "text-green-700 border-green-200 hover:bg-green-50"}
              >
                {archiveTab === "active" ? "Ukryj / archiwizuj" : "Przywróć kontakt"}
              </Button>
            </div>
          </div>
        )}
      </div>

      {showMeetingModal && (
        <ScheduleMeetingModal
          lead={{ ...lead, contact_notes: notes }}
          currentUser={currentUser}
          onClose={() => { setShowMeetingModal(false); setStatus(lead.status); }}
          onSuccess={() => {
            setShowMeetingModal(false);
            onMeetingScheduled();
            setExpanded(false);
          }}
        />
      )}
    </>
  );
}
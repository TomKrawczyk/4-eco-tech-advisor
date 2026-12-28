import React, { useState, useMemo, useEffect, useRef } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  ArrowLeft, Search, UserCheck, CheckSquare, Square,
  RotateCcw, Pencil, Check, X, MessageSquare, Calendar, Clock, Upload, Archive, ArchiveRestore, Copy, Download, Trash2, FileDown
} from "lucide-react";
import PackageImportModal from "@/components/contact-packages/PackageImportModal";
import exportPackageToExcel from "@/components/contact-packages/exportPackageToExcel";
import ScheduleMeetingModal from "@/components/contact-packages/ScheduleMeetingModal";
import LeadExtraData from "@/components/contact-packages/LeadExtraData";
import LeadNotesTimeline from "@/components/contact-packages/LeadNotesTimeline";
import LeadNotePreview from "@/components/contact-packages/LeadNotePreview";
import PrivateAssigneesEditor from "@/components/contact-packages/PrivateAssigneesEditor";
import useIsMainAdmin from "@/components/shared/useIsMainAdmin";
import { isHiddenFromAdvisor } from "@/components/contact-packages/leadExpiry";
import { getDirectorAssignableUsers } from "@/components/contact-packages/directorAssignable";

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

const STATUS_COLORS = {
  unassigned: "bg-gray-100 text-gray-600",
  assigned: "bg-blue-50 text-blue-700",
  contacted: "bg-green-50 text-green-700",
  interested: "bg-green-50 text-green-700",
  not_interested: "bg-red-50 text-red-700",
  no_answer: "bg-yellow-50 text-yellow-700",
  wrong_number: "bg-rose-50 text-rose-700",
  callback: "bg-purple-50 text-purple-700",
  meeting_scheduled: "bg-blue-50 text-blue-700",
  offer_submitted: "bg-orange-50 text-orange-700",
  contract_signed: "bg-emerald-200 text-emerald-900",
  withdrawn: "bg-stone-100 text-stone-700",
  no_pv_install: "bg-slate-200 text-slate-800",
  other_ph_contact: "bg-cyan-50 text-cyan-700",
};

export default function PackageDetailView({ pkg, currentUser, onBack, onPackageUpdated, onExportAll, exportingAll }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selected, setSelected] = useState(new Set());
  const [expandedLeadId, setExpandedLeadId] = useState(null);
  const [assignTarget, setAssignTarget] = useState("");
  const [assignDropdown, setAssignDropdown] = useState(false);
  const [editingGroup, setEditingGroup] = useState(false);
  const [newGroupId, setNewGroupId] = useState(pkg.group_id || "");
  const [showAppendImport, setShowAppendImport] = useState(false);
  const [archiveTab, setArchiveTab] = useState("active");
  const [sortMode, setSortMode] = useState("created");
  const [assignedFilter, setAssignedFilter] = useState("all");
  const [yearFilter, setYearFilter] = useState("all");
  const [leadDrafts, setLeadDrafts] = useState({});
  const [meetingLead, setMeetingLead] = useState(null);
  const [exporting, setExporting] = useState(false);

  const isAdmin = currentUser?.role === "admin";
  const isDirector = currentUser?.role === "structure_director";
  const { isMainAdmin } = useIsMainAdmin();
  const canExport = isAdmin || currentUser?.role === "group_leader" || currentUser?.role === "team_leader";

  // Synchronizuj newGroupId gdy pkg się zmieni (po zapisie przez rodzica)
  useEffect(() => {
    setNewGroupId(pkg.group_id || "");
  }, [pkg.group_id]);

  // Wszystkie leady w tej paczce
  const { data: leads = [], isLoading } = useQuery({
    queryKey: ["leads", pkg.id],
    queryFn: () => base44.entities.ContactLead.filter({ package_id: pkg.id }),
  });

  // Użytkownicy do przypisania — pobieramy pełną listę, żeby uwzględnić też liderów grupy
  const { data: allUsers = [] } = useQuery({
    queryKey: ["allowed-users-assign", pkg.group_id],
    queryFn: () => base44.entities.AllowedUser.list(),
  });

  const { data: allGroups = [] } = useQuery({
    queryKey: ["groups-all"],
    queryFn: () => base44.entities.Group.list(),
  });

  // Eksport paczki z raportami — pobiera raporty dopasowane do leadów (po telefonie/nazwie).
  const handleExport = async () => {
    if (exporting || leads.length === 0) return;
    setExporting(true);
    try {
      const [phoneReports, meetingReports] = await Promise.all([
        base44.entities.PhoneContactReport.list("-created_date", 10000).catch(() => []),
        base44.entities.MeetingReport.list("-created_date", 10000).catch(() => []),
      ]);
      exportPackageToExcel(pkg, leads, { phoneReports, meetingReports });
    } finally {
      setExporting(false);
    }
  };

  // Eksport tylko wygasłych kontaktów (niezainteresowany / brak odpowiedzi / błędny numer)
  const handleExportExpired = async () => {
    if (exporting || filtered.length === 0) return;
    setExporting(true);
    try {
      const [phoneReports, meetingReports] = await Promise.all([
        base44.entities.PhoneContactReport.list("-created_date", 10000).catch(() => []),
        base44.entities.MeetingReport.list("-created_date", 10000).catch(() => []),
      ]);
      exportPackageToExcel({ ...pkg, name: `${pkg.name} — wygasłe` }, filtered, { phoneReports, meetingReports });
    } finally {
      setExporting(false);
    }
  };

  const updateGroupMutation = useMutation({
    mutationFn: (groupId) => {
      const g = allGroups.find(g => g.id === groupId);
      const patch = { group_id: groupId || "", group_name: g?.name || "" };
      return base44.entities.ContactPackage.update(pkg.id, patch);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["contact-packages"] });
      setEditingGroup(false);
      if (onPackageUpdated) onPackageUpdated();
    },
  });

  const currentGroup = allGroups.find(g => g.id === pkg.group_id);
  const groupLeaderIds = currentGroup?.group_leader_ids || currentGroup?.data?.group_leader_ids || [];
  const groupLeaderId = currentGroup?.group_leader_id || currentGroup?.data?.group_leader_id;
  const allowedGroupLeaderIds = new Set([groupLeaderId, ...groupLeaderIds].filter(Boolean));

  const salesUsers = allUsers
    .map(u => ({
      id: u.id,
      email: u.email || u.data?.email,
      name: u.name || u.data?.name || u.email || u.data?.email,
      role: u.role || u.data?.role,
      group_id: u.group_id || u.data?.group_id,
      managed_group_ids: u.managed_group_ids || u.data?.managed_group_ids || [],
    }))
    .filter(u => u.email && ["advisor", "team_leader", "group_leader", "structure_director"].includes(u.role));

  // Grupy bieżącego lidera (własna grupa + grupy, których jest liderem)
  const myLeaderGroupIds = new Set([currentUser?.groupId].filter(Boolean));
  allGroups.forEach(g => {
    const ids = g.group_leader_ids || g.data?.group_leader_ids || [];
    const legacy = g.group_leader_id || g.data?.group_leader_id;
    if ([legacy, ...ids].some(id => id && (id === currentUser?.allowedUserId || id === currentUser?.email))) myLeaderGroupIds.add(g.id);
  });
  // Dyrektorzy struktury zarządzający którąś z grup bieżącego lidera
  const directorsOfMyGroups = salesUsers.filter(u =>
    u.role === "structure_director" && u.managed_group_ids.some(gid => myLeaderGroupIds.has(gid))
  );

  const pkgAssignedEmails = pkg.assigned_user_emails?.length
    ? pkg.assigned_user_emails
    : (pkg.assigned_user_email ? [pkg.assigned_user_email] : []);

  // Dyrektor struktury: w swojej paczce przydziela kontakty każdemu z zarządzanych grup
  const isGroupOrTeamLeader = currentUser?.role === "group_leader" || currentUser?.role === "team_leader";
  const baseAssignable = isDirector ? getDirectorAssignableUsers(salesUsers, allGroups, currentUser?.managedGroupIds || []) : salesUsers.filter(u => {
    if (pkg.is_private) {
      // Paczka prywatna: admin może przypisać do dowolnego handlowca,
      // pozostali — do handlowców przypisanych do paczki
      return isAdmin || pkgAssignedEmails.includes(u.email);
    }
    if (u.role === "advisor" || u.role === "team_leader") return u.group_id === pkg.group_id;
    if (u.role === "group_leader") return u.group_id === pkg.group_id || allowedGroupLeaderIds.has(u.id);
    return false;
  });
  // Lider grupy / team lider może przypisać kontakt także dyrektorowi swojej grupy
  const assignableUsers = isGroupOrTeamLeader
    ? [...baseAssignable, ...directorsOfMyGroups.filter(d => !baseAssignable.some(u => u.email === d.email))]
    : baseAssignable;

  const canAssignToSelf = currentUser?.role === "team_leader" || currentUser?.role === "group_leader";
  const advisors = canAssignToSelf && currentUser?.email && !assignableUsers.some(u => u.email === currentUser.email)
    ? [
        {
          id: "self",
          email: currentUser.email,
          name: currentUser.displayName || currentUser.full_name || currentUser.email,
          role: currentUser.role,
        },
        ...assignableUsers,
      ]
    : assignableUsers;

  const handleAssignSelected = () => {
    const user = advisors.find(u => u.email === assignTarget);
    if (!user) return;

    assignMutation.mutate({
      leadIds: Array.from(selected),
      userEmail: user.email,
      userName: user.name,
    });
  };

  // Wspólna funkcja do przeliczenia i zapisania assigned_count w paczce
  const recalcAssignedCount = async () => {
    // Pobierz świeży stan leadów (z opóźnieniem żeby baza zdążyła zapisać)
    await new Promise(r => setTimeout(r, 300));
    const fresh = await base44.entities.ContactLead.filter({ package_id: pkg.id });
    const total = fresh.length;
    const assigned = fresh.filter(l => l.assigned_user_email).length;
    await base44.entities.ContactPackage.update(pkg.id, {
      total_count: total,
      assigned_count: assigned,
    });
  };

  const assignMutation = useMutation({
    mutationFn: async ({ leadIds, userEmail, userName }) => {
      await base44.functions.invoke('assignContactLeads', {
        leadIds,
        userEmail,
        userName,
        packageId: pkg.id,
      });
    },
    onSuccess: async () => {
      setSelected(new Set());
      setAssignTarget("");
      setAssignDropdown(false);
      // Wymuś refetch zamiast tylko invalidate — gwarancja świeżych danych w UI
      await Promise.all([
        qc.refetchQueries({ queryKey: ["leads", pkg.id] }),
        qc.refetchQueries({ queryKey: ["contact-packages"] }),
      ]);
    },
    onError: (err) => {
      const msg = err?.response?.data?.error || err?.message || "Nieznany błąd";
      alert("Nie udało się przypisać kontaktów: " + msg);
    },
  });

  const unassignMutation = useMutation({
    mutationFn: async (leadIds) => {
      const nowIso = new Date().toISOString();
      const historyRows = [];
      for (const id of leadIds) {
        const lead = leads.find(l => l.id === id);
        if (lead?.assigned_user_email) {
          historyRows.push({
            lead_id: id,
            package_id: pkg.id,
            package_name: pkg.name || "",
            group_id: lead.group_id || pkg.group_id || "",
            client_name: lead.client_name || "",
            client_phone: lead.client_phone || "",
            assigned_user_email: "",
            assigned_user_name: "",
            previous_user_email: lead.assigned_user_email,
            previous_user_name: lead.assigned_user_name || lead.assigned_user_email,
            action: "unassigned",
            performed_by_email: currentUser.email,
            performed_by_name: currentUser.displayName || currentUser.full_name || currentUser.email,
            assigned_at: nowIso,
          });
        }
        await base44.entities.ContactLead.update(id, {
          assigned_user_email: "",
          assigned_user_name: "",
          assigned_at: "",
          status: "unassigned",
        });
      }
      if (historyRows.length > 0) {
        await base44.entities.ContactAssignmentHistory.bulkCreate(historyRows);
      }
      await recalcAssignedCount();
    },
    onSuccess: async () => {
      setSelected(new Set());
      // Wymuś refetch zamiast tylko invalidate — gwarancja świeżych danych w UI
      await Promise.all([
        qc.refetchQueries({ queryKey: ["leads", pkg.id] }),
        qc.refetchQueries({ queryKey: ["contact-packages"] }),
      ]);
    },
  });

  const archiveMutation = useMutation({
    mutationFn: async ({ leadIds, archived }) => {
      for (const id of leadIds) {
        await base44.entities.ContactLead.update(id, archived ? {
          is_archived: true,
          archived_at: new Date().toISOString(),
          archived_by_email: currentUser.email,
          archived_by_name: currentUser.displayName || currentUser.full_name || currentUser.email,
        } : {
          is_archived: false,
          archived_at: "",
          archived_by_email: "",
          archived_by_name: "",
        });
      }
    },
    onSuccess: async () => {
      setSelected(new Set());
      await qc.refetchQueries({ queryKey: ["leads", pkg.id] });
    },
  });

  // Przywrócenie wygasłego kontaktu do aktywnej listy — czyści status wygaśnięcia
  // i datę kontaktu, dzięki czemu reguły ukrywania przestają go dotyczyć.
  const restoreExpiredMutation = useMutation({
    mutationFn: (leadIds) =>
      base44.entities.ContactLead.bulkUpdate(leadIds.map(id => {
        const lead = leads.find(l => l.id === id);
        return {
          id,
          status: lead?.assigned_user_email ? "assigned" : "unassigned",
          contacted_at: null,
        };
      })),
    onSuccess: async () => {
      setSelected(new Set());
      await qc.refetchQueries({ queryKey: ["leads", pkg.id] });
    },
  });

  const updateLeadStatusMutation = useMutation({
    mutationFn: ({ id, status, notes }) =>
      base44.entities.ContactLead.update(id, {
        status,
        contact_notes: notes,
        contacted_at: new Date().toISOString(),
      }),
    onSuccess: async () => {
      await qc.refetchQueries({ queryKey: ["leads", pkg.id] });
    },
  });

  // --- Automatyczne wykrywanie duplikatów (po numerze telefonu lub nazwisku) ---
  const dupCheckedRef = useRef(false);
  useEffect(() => {
    if (isLoading || leads.length === 0 || dupCheckedRef.current) return;
    dupCheckedRef.current = true;

    const normPhone = (p) => (p || "").replace(/\D/g, "").slice(-9);
    const dupKey = (l) => {
      const ph = normPhone(l.client_phone);
      if (ph.length >= 6) return "p:" + ph;
      const name = (l.client_name || "").trim().toLowerCase();
      return name ? "n:" + name : null;
    };

    // Porównujemy też z zarchiwizowanymi (jako punkt odniesienia), ale duplikatem oznaczamy tylko aktywne
    const candidates = leads.filter(l => l.is_duplicate !== true && l.duplicate_ignored !== true);
    const groups = {};
    for (const l of candidates) {
      const k = dupKey(l);
      if (!k) continue;
      if (!groups[k]) groups[k] = [];
      groups[k].push(l);
    }

    const toMark = [];
    Object.values(groups).forEach(g => {
      if (g.length < 2) return;
      const sorted = [...g].sort((a, b) => new Date(a.created_date) - new Date(b.created_date));
      // Jeśli w grupie jest kontakt zarchiwizowany — on jest oryginałem, a wszystkie aktywne kopie to duplikaty.
      // W przeciwnym razie: przypisany > najstarszy.
      const original = sorted.find(l => l.is_archived === true)
        || sorted.find(l => l.assigned_user_email)
        || sorted[0];
      sorted.filter(l => l.id !== original.id && l.is_archived !== true).forEach(l => {
        toMark.push({ id: l.id, is_duplicate: true, duplicate_of: original.client_name || "" });
      });
    });

    if (toMark.length > 0) {
      base44.entities.ContactLead.bulkUpdate(toMark).then(() => {
        qc.refetchQueries({ queryKey: ["leads", pkg.id] });
      });
    }
  }, [leads, isLoading, pkg.id, qc]);

  const restoreDuplicateMutation = useMutation({
    mutationFn: (leadIds) =>
      base44.entities.ContactLead.bulkUpdate(leadIds.map(id => ({ id, is_duplicate: false, duplicate_ignored: true }))),
    onSuccess: async () => {
      setSelected(new Set());
      await qc.refetchQueries({ queryKey: ["leads", pkg.id] });
    },
  });

  // Trwałe usunięcie pojedynczego kontaktu — tylko główny admin
  const deleteLeadMutation = useMutation({
    mutationFn: async (leadId) => {
      await base44.entities.ContactLead.delete(leadId);
      await recalcAssignedCount();
    },
    onSuccess: async () => {
      setExpandedLeadId(null);
      await Promise.all([
        qc.refetchQueries({ queryKey: ["leads", pkg.id] }),
        qc.refetchQueries({ queryKey: ["contact-packages"] }),
      ]);
    },
    onError: (err) => {
      const msg = err?.response?.data?.error || err?.message || "Nieznany błąd";
      alert("Nie udało się usunąć kontaktu: " + msg);
    },
  });

  const handleDeleteLead = (lead) => {
    if (!isMainAdmin) return;
    const ok = window.confirm(
      `Czy na pewno chcesz TRWALE usunąć kontakt „${lead.client_name || "Klient"}"?\nTa operacja jest nieodwracalna.`
    );
    if (!ok) return;
    setSelected(prev => {
      const n = new Set(prev);
      n.delete(lead.id);
      return n;
    });
    deleteLeadMutation.mutate(lead.id);
  };

  // Trwałe usunięcie zaznaczonej partii kontaktów — tylko główny admin
  const deleteBatchMutation = useMutation({
    mutationFn: async (leadIds) => {
      for (const id of leadIds) {
        await base44.entities.ContactLead.delete(id);
      }
      await recalcAssignedCount();
    },
    onSuccess: async () => {
      setSelected(new Set());
      await Promise.all([
        qc.refetchQueries({ queryKey: ["leads", pkg.id] }),
        qc.refetchQueries({ queryKey: ["contact-packages"] }),
      ]);
    },
    onError: (err) => {
      const msg = err?.response?.data?.error || err?.message || "Nieznany błąd";
      alert("Nie udało się usunąć kontaktów: " + msg);
    },
  });

  const handleDeleteSelected = () => {
    if (!isMainAdmin) return;
    const ids = Array.from(selected);
    if (ids.length === 0) return;
    const ok = window.confirm(
      `Czy na pewno chcesz TRWALE usunąć ${ids.length} zaznaczonych kontaktów?\nTa operacja jest nieodwracalna.`
    );
    if (!ok) return;
    deleteBatchMutation.mutate(ids);
  };

  // Liczba kontaktów przypisanych do każdego handlowca (aktywne, bez duplikatów).
  // Uwzględniamy wszystkich przypisywalnych handlowców z grupy paczki (count 0, gdy
  // nie mają jeszcze przypisanych leadów) — dzięki temu widać ich w filtrze i
  // licznikach od razu, a nie dopiero gdy otrzymają pierwszy kontakt.
  const advisorCounts = useMemo(() => {
    const map = {};
    assignableUsers.forEach(u => {
      if (!map[u.email]) map[u.email] = { name: u.name || u.email, count: 0 };
    });
    leads.forEach(l => {
      if (l.is_archived === true || l.is_duplicate === true) return;
      if (!l.assigned_user_email) return;
      if (!map[l.assigned_user_email]) map[l.assigned_user_email] = { name: l.assigned_user_name || l.assigned_user_email, count: 0 };
      map[l.assigned_user_email].count += 1;
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leads, assignableUsers]);

  // Rok wyciągany z numeru umowy zapisanego w extra_data (np. "111/KS/001/01/2022" → 2022).
  // Szukamy wartości w extra_data kończących się na /YYYY (4-cyfrowy rok po ostatnim ukośniku).
  const extractYearFromLead = (l) => {
    const m = (v) => {
      if (!v) return null;
      const s = String(v).trim();
      const match = s.match(/\/(\d{4})\s*$/);
      return match ? Number(match[1]) : null;
    };
    const candidates = [
      ...Object.values(l.extra_data || {}),
      l.notes,
      l.contact_notes,
    ];
    for (const c of candidates) {
      const y = m(c);
      if (y) return y;
    }
    return null;
  };

  const availableYears = useMemo(() => {
    const years = new Set();
    leads.forEach(l => {
      const y = extractYearFromLead(l);
      if (y) years.add(y);
    });
    return Array.from(years).sort((a, b) => b - a);
  }, [leads]);

  const leadHasYear = (l, year) => extractYearFromLead(l) === year;

  const filtered = useMemo(() => {
    return leads.filter(l => {
      const matchSearch =
        !search ||
        l.client_name?.toLowerCase().includes(search.toLowerCase()) ||
        l.client_phone?.includes(search) ||
        l.postal_code?.includes(search) ||
        l.assigned_user_name?.toLowerCase().includes(search.toLowerCase());
      const matchStatus = statusFilter === "all" || l.status === statusFilter;
      const matchArchive =
        archiveTab === "archived" ? l.is_archived === true :
        archiveTab === "duplicates" ? l.is_duplicate === true && l.is_archived !== true :
        archiveTab === "expired" ? l.is_archived !== true && l.is_duplicate !== true && isHiddenFromAdvisor(l) :
        l.is_archived !== true && l.is_duplicate !== true && !isHiddenFromAdvisor(l);
      const matchAssigned =
        assignedFilter === "all" ||
        (assignedFilter === "__none__" ? !l.assigned_user_email : l.assigned_user_email === assignedFilter);
      const matchYear = yearFilter === "all" || leadHasYear(l, Number(yearFilter));
      return matchSearch && matchStatus && matchArchive && matchAssigned && matchYear;
    }).sort((a, b) => {
      if (sortMode === "postal_code") return (a.postal_code || "999999").localeCompare(b.postal_code || "999999", "pl");
      if (sortMode === "name") return (a.client_name || "").localeCompare(b.client_name || "", "pl");
      return 0;
    });
  }, [leads, search, statusFilter, archiveTab, sortMode, assignedFilter, yearFilter]);

  const toggleSelect = (id) => {
    setSelected(prev => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  const selectAll = () => {
    if (selected.size === filtered.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map(l => l.id)));
    }
  };

  // Szybkie zaznaczanie partii nieprzypisanych kontaktów (5/10/15/20/25)
  const selectBatch = (n) => {
    // Dyrektor może dalej rozdzielać kontakty przypisane do niego samego
    const candidates = filtered.filter(l =>
      (!l.assigned_user_email || (isDirector && l.assigned_user_email === currentUser.email)) && !selected.has(l.id)
    );
    const ids = candidates.slice(0, n).map(l => l.id);
    if (ids.length === 0) return;
    setSelected(prev => new Set([...prev, ...ids]));
  };

  const stats = useMemo(() => {
    const activeLeads = leads.filter(l => l.is_archived !== true && l.is_duplicate !== true);
    const archived = leads.filter(l => l.is_archived === true).length;
    const duplicates = leads.filter(l => l.is_duplicate === true && l.is_archived !== true).length;
    // Wygasłe: niezainteresowany / brak odpowiedzi / błędny numer po terminie
    const expired = activeLeads.filter(l => isHiddenFromAdvisor(l)).length;
    const total = activeLeads.length - expired;
    const assigned = activeLeads.filter(l => l.assigned_user_email && !isHiddenFromAdvisor(l)).length;
    const unassigned = total - assigned;
    const interested = activeLeads.filter(l => (l.status === "interested" || l.status === "meeting_scheduled") && !isHiddenFromAdvisor(l)).length;
    // Rozbicie po statusach (dla admina i lidera grupy) — liczy aktywne, niewygasłe leady
    const statusCounts = {};
    Object.keys(STATUS_LABELS).forEach(s => { statusCounts[s] = 0; });
    activeLeads.forEach(l => {
      if (isHiddenFromAdvisor(l)) return;
      const s = l.status || "unassigned";
      if (statusCounts[s] !== undefined) statusCounts[s]++;
    });
    return { total, assigned, unassigned, interested, archived, duplicates, expired, statusCounts };
  }, [leads]);

  const canSeeStatusBreakdown = isAdmin || currentUser?.role === "group_leader";

  const getLeadDraft = (lead) => leadDrafts[lead.id] || {
    status: lead.status,
    notes: lead.contact_notes || "",
  };

  const updateLeadDraft = (lead, patch) => {
    setLeadDrafts((prev) => ({
      ...prev,
      [lead.id]: {
        status: prev[lead.id]?.status ?? lead.status,
        notes: prev[lead.id]?.notes ?? lead.contact_notes ?? "",
        ...patch,
      },
    }));
  };

  const handleLeadSave = (lead) => {
    const draft = getLeadDraft(lead);
    if (draft.status === "meeting_scheduled") {
      setMeetingLead({ ...lead, contact_notes: draft.notes });
      return;
    }

    updateLeadStatusMutation.mutate({
      id: lead.id,
      status: draft.status,
      notes: draft.notes,
    });
  };

  return (
    <div className="space-y-5">
      {/* Back + header */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
        >
          <ArrowLeft className="w-5 h-5 text-gray-600" />
        </button>
        <div className="flex-1">
          <h1 className="text-xl font-bold text-gray-900">{pkg.name}</h1>
          {pkg.description && <p className="text-sm text-gray-500">{pkg.description}</p>}
          {/* Edycja handlowców paczki prywatnej — tylko admin */}
          {isAdmin && pkg.is_private && (
            <div className="mt-1">
              <PrivateAssigneesEditor
                pkg={pkg}
                salesUsers={salesUsers}
                onSaved={onPackageUpdated}
              />
            </div>
          )}
          {/* Lider grupy: przekazanie całej paczki grupy dyrektorowi struktury */}
          {!isAdmin && currentUser?.role === "group_leader" && !pkg.is_private && directorsOfMyGroups.length > 0 && (
            <div className="mt-1">
              <PrivateAssigneesEditor
                pkg={{ ...pkg, assigned_to_director: true }}
                salesUsers={directorsOfMyGroups}
                directorMode
                onSaved={onPackageUpdated}
              />
            </div>
          )}
          {/* Edycja grupy — tylko admin */}
          {isAdmin && !pkg.is_private && (
            <div className="flex items-center gap-2 mt-1">
              {editingGroup ? (
                <>
                  <select
                    value={newGroupId}
                    onChange={e => setNewGroupId(e.target.value)}
                    className="border border-gray-200 rounded-lg px-2 py-1 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-green-200"
                  >
                    <option value="">— brak grupy —</option>
                    {allGroups.map(g => (
                      <option key={g.id} value={g.id}>{g.name}</option>
                    ))}
                  </select>
                  <button
                    onClick={() => updateGroupMutation.mutate(newGroupId)}
                    className="p-1 rounded hover:bg-green-50 text-green-600"
                    title="Zapisz"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => { setEditingGroup(false); setNewGroupId(pkg.group_id || ""); }}
                    className="p-1 rounded hover:bg-gray-100 text-gray-400"
                    title="Anuluj"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </>
              ) : (
                <button
                  onClick={() => setEditingGroup(true)}
                  className="flex items-center gap-1 text-xs text-gray-400 hover:text-gray-700 transition-colors"
                >
                  <Pencil className="w-3 h-3" />
                  {pkg.group_name ? `Grupa: ${pkg.group_name}` : "Brak grupy — kliknij aby przypisać"}
                </button>
              )}
            </div>
          )}
        </div>
        {onExportAll && canExport && (
          <Button
            size="sm"
            variant="outline"
            disabled={exportingAll}
            onClick={onExportAll}
            className="gap-2"
            title="Jeden raport ze wszystkich paczek kontaktów"
          >
            <FileDown className="w-4 h-4" />
            {exportingAll ? "Generowanie..." : "Raport wszystkich paczek"}
          </Button>
        )}
        {canExport && (
          <Button
            size="sm"
            variant="outline"
            disabled={leads.length === 0 || exporting}
            onClick={handleExport}
            className="gap-2 border-blue-200 text-blue-700 hover:bg-blue-50"
          >
            <Download className="w-4 h-4" />
            {exporting ? "Eksportowanie..." : "Eksport do Excela"}
          </Button>
        )}
        <Button
          size="sm"
          onClick={() => setShowAppendImport(true)}
          className="bg-green-600 hover:bg-green-700 text-white gap-2"
        >
          <Upload className="w-4 h-4" />
          Doimportuj
        </Button>
        <Badge variant="outline" className="text-xs">
          {new Date(pkg.created_date).toLocaleDateString("pl-PL")}
        </Badge>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {[
          { label: "Łącznie", value: stats.total, color: "text-gray-900" },
          { label: "Przypisanych", value: stats.assigned, color: "text-blue-700" },
          { label: "Nieprzypisanych", value: stats.unassigned, color: "text-orange-600" },
          { label: "Zainteresowanych", value: stats.interested, color: "text-green-700" },
        ].map(s => (
          <div key={s.label} className="bg-white border border-gray-200 rounded-xl p-3 text-center">
            <div className={`text-2xl font-bold ${s.color}`}>{s.value}</div>
            <div className="text-xs text-gray-500 mt-0.5">{s.label}</div>
          </div>
        ))}
      </div>

      {/* Rozbicie po statusach — tylko admin i lider grupy */}
      {canSeeStatusBreakdown && (
        <div className="bg-white border border-gray-200 rounded-xl p-3">
          <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">Liczba kontaktów wg statusu</div>
          <div className="flex flex-wrap gap-2">
            {Object.entries(STATUS_LABELS).map(([key, label]) => {
              const count = stats.statusCounts[key] || 0;
              const color = STATUS_COLORS[key] || "bg-gray-100 text-gray-600";
              return (
                <span
                  key={key}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${color}`}
                  title={`${label}: ${count}`}
                >
                  {label}
                  <span className="font-bold">{count}</span>
                </span>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex gap-2 flex-wrap">
        <Button
          size="sm"
          variant={archiveTab === "active" ? "default" : "outline"}
          onClick={() => { setArchiveTab("active"); setSelected(new Set()); }}
          className={archiveTab === "active" ? "bg-green-600 hover:bg-green-700 text-white" : ""}
        >
          Aktywne ({stats.total})
        </Button>
        <Button
          size="sm"
          variant={archiveTab === "archived" ? "default" : "outline"}
          onClick={() => { setArchiveTab("archived"); setSelected(new Set()); }}
          className={archiveTab === "archived" ? "bg-gray-700 hover:bg-gray-800 text-white" : ""}
        >
          Zarchiwizowane ({stats.archived})
        </Button>
        <Button
          size="sm"
          variant={archiveTab === "duplicates" ? "default" : "outline"}
          onClick={() => { setArchiveTab("duplicates"); setSelected(new Set()); }}
          className={archiveTab === "duplicates" ? "bg-orange-500 hover:bg-orange-600 text-white gap-1" : "gap-1 text-orange-600 border-orange-200 hover:bg-orange-50"}
        >
          <Copy className="w-3.5 h-3.5" />
          Duplikaty ({stats.duplicates})
        </Button>
        {(isAdmin || isGroupOrTeamLeader || isDirector) && (
          <Button
            size="sm"
            variant={archiveTab === "expired" ? "default" : "outline"}
            onClick={() => { setArchiveTab("expired"); setSelected(new Set()); }}
            className={archiveTab === "expired" ? "bg-amber-600 hover:bg-amber-700 text-white gap-1" : "gap-1 text-amber-600 border-amber-200 hover:bg-amber-50"}
            title="Niezainteresowani, brak odpowiedzi i błędny numer — ukryte z widoków handlowców"
          >
            <Archive className="w-3.5 h-3.5" />
            Wygasłe ({stats.expired})
          </Button>
        )}
      </div>

      {/* Liczniki przypisań handlowców */}
      {Object.keys(advisorCounts).length > 0 && (
        <div className="flex flex-wrap gap-2 items-center">
          <span className="text-xs font-semibold text-gray-500 uppercase">Przypisania:</span>
          {Object.entries(advisorCounts).sort((a, b) => b[1].count - a[1].count).map(([email, c]) => (
            <button
              key={email}
              onClick={() => setAssignedFilter(assignedFilter === email ? "all" : email)}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium border transition-colors ${
                assignedFilter === email
                  ? "bg-green-600 border-green-600 text-white"
                  : "bg-green-50 border-green-100 text-green-800 hover:bg-green-100"
              }`}
            >
              {c.name}
              <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${assignedFilter === email ? "bg-white text-green-700" : "bg-green-600 text-white"}`}>
                {c.count}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Filters + bulk actions */}
      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-48">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <Input placeholder="Szukaj kontaktu..." value={search} onChange={e => setSearch(e.target.value)} className="pl-9" />
        </div>
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="all">Wszystkie statusy</option>
          {Object.entries(STATUS_LABELS).map(([v, l]) => (
            <option key={v} value={v}>{l}</option>
          ))}
        </select>
        <select
          value={assignedFilter}
          onChange={e => setAssignedFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="all">Wszyscy handlowcy</option>
          <option value="__none__">Nieprzypisane</option>
          {Object.entries(advisorCounts).map(([email, c]) => (
            <option key={email} value={email}>{c.name} — {email} ({c.count})</option>
          ))}
        </select>
        <select
          value={yearFilter}
          onChange={e => setYearFilter(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="all">Wszystkie lata</option>
          {availableYears.map(y => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        <select
          value={sortMode}
          onChange={e => setSortMode(e.target.value)}
          className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white"
        >
          <option value="created">Kolejność importu</option>
          <option value="postal_code">Sortuj po kodzie pocztowym</option>
          <option value="name">Sortuj po nazwisku</option>
        </select>
      </div>

      {/* Szybkie zaznaczanie partii nieprzypisanych kontaktów */}
      {archiveTab === "active" && (
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Zaznacz partię:</span>
          {[5, 10, 15, 20, 25].map(n => (
            <button
              key={n}
              onClick={() => selectBatch(n)}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-green-200 bg-green-50 text-green-700 hover:bg-green-100 transition-colors"
            >
              {n}
            </button>
          ))}
          {selected.size > 0 && (
            <button
              onClick={() => setSelected(new Set())}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 text-gray-500 hover:bg-gray-50 transition-colors"
            >
              Wyczyść ({selected.size})
            </button>
          )}
        </div>
      )}

      {/* Eksport wygasłych kontaktów — tylko admin */}
      {archiveTab === "expired" && isAdmin && (
        <div className="flex items-center gap-3 flex-wrap bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
          <div className="text-sm text-amber-800">
            <span className="font-semibold">{filtered.length}</span> wygasłych kontaktów — niezainteresowani, brak odpowiedzi i błędny numer. Te kontakty są ukryte z widoków handlowców, liderów grup i team liderów.
          </div>
          <Button
            size="sm"
            onClick={handleExportExpired}
            disabled={exporting || filtered.length === 0}
            className="ml-auto bg-amber-600 hover:bg-amber-700 text-white gap-1"
          >
            <Download className="w-4 h-4" />
            {exporting ? "Eksport..." : "Pobierz do Excel"}
          </Button>
        </div>
      )}

      {/* Bulk action bar */}
      {selected.size > 0 && (
        <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center gap-3 flex-wrap">
          <span className="text-sm font-medium text-green-800">
            Wybrano: {selected.size} kontaktów
          </span>
          <div className="flex items-center gap-2 ml-auto flex-wrap">
            <div className="flex items-center gap-2 flex-wrap">
              <select
                value={assignTarget}
                onChange={(e) => setAssignTarget(e.target.value)}
                className="h-8 rounded-md border border-green-200 bg-white px-3 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-green-200"
              >
                <option value="">Wybierz osobę…</option>
                {advisors.map(u => (
                  <option key={u.id} value={u.email}>
                    {u.name} — {u.email} ({u.role === "group_leader" ? "lider grupy" : u.role === "team_leader" ? "team leader" : u.role === "structure_director" ? "dyrektor struktury" : "handlowiec"})
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                disabled={!assignTarget || assignMutation.isPending}
                className="bg-green-600 hover:bg-green-700 text-white gap-1"
                onClick={handleAssignSelected}
              >
                <UserCheck className="w-4 h-4" />
                Przypisz
              </Button>
            </div>
            {archiveTab === "duplicates" ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => restoreDuplicateMutation.mutate(Array.from(selected))}
                  disabled={restoreDuplicateMutation.isPending}
                  className="gap-1 text-green-700 border-green-200 hover:bg-green-50"
                >
                  <RotateCcw className="w-4 h-4" />
                  To nie duplikat — przywróć
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => archiveMutation.mutate({ leadIds: Array.from(selected), archived: true })}
                  className="gap-1 text-gray-700 border-gray-300 hover:bg-gray-50"
                >
                  <Archive className="w-4 h-4" />
                  Archiwizuj
                </Button>
              </>
            ) : archiveTab === "active" ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => unassignMutation.mutate(Array.from(selected))}
                  className="gap-1 text-orange-600 border-orange-200 hover:bg-orange-50"
                >
                  <RotateCcw className="w-4 h-4" />
                  Cofnij przypisanie
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => archiveMutation.mutate({ leadIds: Array.from(selected), archived: true })}
                  className="gap-1 text-gray-700 border-gray-300 hover:bg-gray-50"
                >
                  <Archive className="w-4 h-4" />
                  Ukryj / archiwizuj
                </Button>
              </>
            ) : archiveTab === "expired" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => restoreExpiredMutation.mutate(Array.from(selected))}
                disabled={restoreExpiredMutation.isPending}
                className="gap-1 text-green-700 border-green-200 hover:bg-green-50"
              >
                <ArchiveRestore className="w-4 h-4" />
                {restoreExpiredMutation.isPending ? "Przywracanie…" : "Przywróć do aktywnych"}
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => archiveMutation.mutate({ leadIds: Array.from(selected), archived: false })}
                className="gap-1 text-green-700 border-green-200 hover:bg-green-50"
              >
                <ArchiveRestore className="w-4 h-4" />
                Przywróć
              </Button>
            )}
            {isMainAdmin && (
              <Button
                size="sm"
                variant="outline"
                onClick={handleDeleteSelected}
                disabled={deleteBatchMutation.isPending}
                className="gap-1 text-red-600 border-red-200 bg-red-50 hover:bg-red-100"
              >
                <Trash2 className="w-4 h-4" />
                {deleteBatchMutation.isPending ? "Usuwanie…" : "Usuń zaznaczone"}
              </Button>
            )}
          </div>
        </div>
      )}

      {showAppendImport && (
        <PackageImportModal
          currentUser={currentUser}
          allGroups={allGroups}
          existingPackage={pkg}
          onClose={() => setShowAppendImport(false)}
          onSuccess={async () => {
            setShowAppendImport(false);
            // Uruchom ponownie wykrywanie duplikatów po doimportowaniu
            dupCheckedRef.current = false;
            await Promise.all([
              qc.refetchQueries({ queryKey: ["leads", pkg.id] }),
              qc.refetchQueries({ queryKey: ["contact-packages"] }),
            ]);
            if (onPackageUpdated) onPackageUpdated();
          }}
        />
      )}

      {/* Lead list */}
      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <div className="w-8 h-8 border-4 border-green-500 border-t-transparent rounded-full animate-spin" />
        </div>
      ) : (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          {/* Table header */}
          <div className="grid grid-cols-[32px_1fr_1fr_1fr_120px] gap-3 px-4 py-2.5 bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-500 uppercase tracking-wide">
            <button onClick={selectAll} className="flex items-center justify-center">
              {selected.size === filtered.length && filtered.length > 0
                ? <CheckSquare className="w-4 h-4 text-green-600" />
                : <Square className="w-4 h-4 text-gray-400" />
              }
            </button>
            <span>Klient</span>
            <span>Telefon / Kod / Adres</span>
            <span>Przypisany do</span>
            <span>Status</span>
          </div>

          {filtered.length === 0 ? (
            <div className="text-center py-12 text-gray-400 text-sm">Brak kontaktów spełniających filtry</div>
          ) : (
            <div className="divide-y divide-gray-50">
              {filtered.map(lead => {
                const advisorNote = lead.contact_notes;
                const importedNote = lead.notes;
                const isExpanded = expandedLeadId === lead.id;
                const hasMeetingDate = lead.status === "meeting_scheduled" && lead.scheduled_meeting_date;
                const meetingDateLabel = hasMeetingDate
                  ? new Date(lead.scheduled_meeting_date).toLocaleDateString("pl-PL", { day: "2-digit", month: "long", year: "numeric" })
                  : "";

                const canEditOwnAssignedLead =
                  archiveTab === "active" &&
                  ["group_leader", "team_leader", "admin"].includes(currentUser?.role);
                const leadDraft = getLeadDraft(lead);

                return (
                  <div key={lead.id} className={selected.has(lead.id) ? "bg-green-50/50" : ""}>
                    <div
                      className="grid grid-cols-[32px_1fr_1fr_1fr_120px] gap-3 px-4 py-3 items-center hover:bg-gray-50 transition-colors cursor-pointer"
                      onClick={() => setExpandedLeadId(isExpanded ? null : lead.id)}
                    >
                      <button
                        onClick={(e) => { e.stopPropagation(); toggleSelect(lead.id); }}
                        className="flex items-center justify-center"
                      >
                        {selected.has(lead.id)
                          ? <CheckSquare className="w-4 h-4 text-green-600" />
                          : <Square className="w-4 h-4 text-gray-300" />
                        }
                      </button>
                      <div className="min-w-0">
                        <span className="font-medium text-gray-900 text-sm truncate block">{lead.client_name}</span>
                        {lead.is_duplicate && (
                          <span className="text-[11px] text-orange-600 flex items-center gap-1">
                            <Copy className="w-3 h-3" />
                            Duplikat{lead.duplicate_of ? `: ${lead.duplicate_of}` : ""}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 truncate">
                        {lead.client_phone && <div>{lead.client_phone}</div>}
                        {lead.postal_code && <div className="text-gray-600">Kod: {lead.postal_code}</div>}
                        {lead.client_address && <div className="text-gray-400">{lead.client_address}</div>}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm text-gray-600 truncate">
                          {lead.assigned_user_name || <span className="text-gray-300 italic">—</span>}
                        </div>
                        {advisorNote && (
                          <div className="mt-1 flex items-start gap-1 text-xs text-gray-500 bg-gray-50 rounded-md px-2 py-1" title={advisorNote}>
                            <MessageSquare className="w-3 h-3 mt-0.5 shrink-0 text-green-600" />
                            <span className="line-clamp-2">{advisorNote}</span>
                          </div>
                        )}
                      </div>
                      <div className="space-y-1">
                        <span className={`block text-xs px-2 py-1 rounded-full font-medium text-center ${STATUS_COLORS[lead.status] || "bg-gray-100 text-gray-600"}`}>
                          {STATUS_LABELS[lead.status] || lead.status}
                        </span>
                        {hasMeetingDate && (
                          <div className="text-[11px] text-purple-700 text-center flex items-center justify-center gap-1">
                            <Calendar className="w-3 h-3" />
                            {lead.scheduled_meeting_date}
                          </div>
                        )}
                      </div>
                      </div>

                      {!isExpanded && (
                      <div className="px-4 pb-2.5 ml-8">
                       <LeadNotePreview leadId={lead.id} />
                      </div>
                      )}

                      {isExpanded && (
                      <div className="px-4 pb-4 ml-8 grid gap-3 sm:grid-cols-2 text-sm">
                        <div className="bg-gray-50 rounded-lg p-3">
                          <div className="text-xs font-semibold text-gray-400 uppercase mb-1">Dane kontaktu</div>
                          <div className="font-medium text-gray-900">{lead.client_name}</div>
                          <div className="text-gray-600">{lead.client_phone || "Brak telefonu"}</div>
                          <div className="text-gray-500">{lead.client_address || "Brak adresu"}</div>
                        </div>
                        <div className="bg-green-50 rounded-lg p-3">
                          <div className="text-xs font-semibold text-green-700 uppercase mb-2">
                            {canEditOwnAssignedLead ? "Status i notatka" : "Notatka doradcy"}
                          </div>
                          {canEditOwnAssignedLead ? (
                            <div className="space-y-3">
                              <select
                                value={leadDraft.status}
                                onChange={(e) => updateLeadDraft(lead, { status: e.target.value })}
                                className="border border-green-200 rounded-lg px-3 py-2 text-sm bg-white w-full"
                              >
                                {Object.entries(STATUS_LABELS).filter(([value]) => value !== "unassigned" && value !== "assigned").map(([value, label]) => (
                                  <option key={value} value={value}>{label}</option>
                                ))}
                              </select>
                              {leadDraft.status === "meeting_scheduled" && (
                                <p className="text-xs text-purple-600">Kliknij „Zapisz zmiany”, aby wybrać termin spotkania.</p>
                              )}
                              <textarea
                                value={leadDraft.notes}
                                onChange={(e) => updateLeadDraft(lead, { notes: e.target.value })}
                                rows={3}
                                className="border border-green-200 rounded-lg px-3 py-2 text-sm w-full resize-none focus:outline-none focus:ring-2 focus:ring-green-200"
                                placeholder="Notatki z rozmowy..."
                              />
                              <Button
                                size="sm"
                                onClick={() => handleLeadSave(lead)}
                                disabled={updateLeadStatusMutation.isPending}
                                className="bg-green-600 hover:bg-green-700 text-white"
                              >
                                Zapisz zmiany
                              </Button>
                            </div>
                          ) : advisorNote ? (
                            <p className="text-gray-700 whitespace-pre-wrap">{advisorNote}</p>
                          ) : (
                            <p className="text-gray-400 italic">Brak notatki doradcy</p>
                          )}
                        </div>
                        {hasMeetingDate && (
                          <div className="sm:col-span-2 bg-purple-50 rounded-lg p-3">
                            <div className="text-xs font-semibold text-purple-700 uppercase mb-1">Umówione spotkanie</div>
                            <div className="flex flex-wrap items-center gap-4 text-purple-900">
                              <span className="flex items-center gap-1"><Calendar className="w-4 h-4" />{meetingDateLabel}</span>
                              {lead.scheduled_meeting_time && (
                                <span className="flex items-center gap-1"><Clock className="w-4 h-4" />{lead.scheduled_meeting_time}</span>
                              )}
                            </div>
                          </div>
                        )}
                        {importedNote && (
                          <div className="sm:col-span-2 bg-yellow-50 rounded-lg p-3">
                            <div className="text-xs font-semibold text-yellow-700 uppercase mb-1">Notatka z importu</div>
                            <p className="text-gray-700 whitespace-pre-wrap">{importedNote}</p>
                          </div>
                        )}
                        <LeadExtraData lead={lead} className="sm:col-span-2" />
                        <div className="sm:col-span-2 bg-yellow-50/40 rounded-lg p-3 border border-yellow-100">
                          <LeadNotesTimeline lead={lead} currentUser={currentUser} />
                        </div>
                        {isMainAdmin && (
                          <div className="sm:col-span-2 flex justify-end pt-2 border-t border-gray-100">
                            <button
                              onClick={() => handleDeleteLead(lead)}
                              disabled={deleteLeadMutation.isPending}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 border border-red-200 bg-red-50 hover:bg-red-100 transition-colors disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              {deleteLeadMutation.isPending ? "Usuwanie…" : "Usuń kontakt"}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {meetingLead && (
        <ScheduleMeetingModal
          lead={meetingLead}
          currentUser={currentUser}
          onClose={() => setMeetingLead(null)}
          onSuccess={async () => {
            setMeetingLead(null);
            await qc.refetchQueries({ queryKey: ["leads", pkg.id] });
          }}
        />
      )}
    </div>
  );
}
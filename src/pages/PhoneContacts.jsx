import React, { useState, useMemo, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import useCurrentUser from "@/components/shared/useCurrentUser";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { RefreshCw, Search, Phone, ChevronDown, ChevronUp, User, BarChart2, Bell, Plus, FileText, Archive, ArchiveRestore, Download } from "lucide-react";
import AssignmentStats from "@/components/meetings/AssignmentStats";
import PageHeader from "@/components/shared/PageHeader";
import DetailsModal from "@/components/shared/DetailsModal";
import ManualAddModal from "@/components/phone-contacts/ManualAddModal";
import PhoneContactReportModal from "@/components/phone-contacts/PhoneContactReportModal";
import ReportStatusBadge from "@/components/phone-contacts/ReportStatusBadge";
import PhoneContactsExportModal from "@/components/phone-contacts/PhoneContactsExportModal";
import SoftErrorBoundary from "@/components/shared/SoftErrorBoundary";
import { motion, AnimatePresence } from "framer-motion";
import { isValid, startOfDay } from "date-fns";
import { isOlderThanDays } from "@/lib/oldRecordVisibility";
import { fetchAllEntityRecords } from "@/lib/fetchAllEntityRecords";

function parseDateStr(str) {
  if (!str) return null;
  const match = str.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (match) {
    const [, d, m, y] = match;
    const date = new Date(parseInt(y), parseInt(m) - 1, parseInt(d));
    if (isValid(date)) return date;
  }
  const parsed = new Date(str);
  if (isValid(parsed)) return parsed;
  return null;
}

function formatDateLabel(str) {
  const today = startOfDay(new Date());
  const d = parseDateStr(str);
  if (!d) return str || "Brak daty";
  const diff = Math.round((startOfDay(d) - today) / 86400000);
  const dayName = d.toLocaleDateString("pl-PL", { weekday: "long" });
  const dateFormatted = d.toLocaleDateString("pl-PL", { day: "2-digit", month: "2-digit", year: "numeric" });
  if (diff === 0) return `Dziś (${dateFormatted})`;
  if (diff === 1) return `Jutro (${dateFormatted})`;
  return `${dayName.charAt(0).toUpperCase() + dayName.slice(1)} (${dateFormatted})`;
}

function PhoneContacts() {
  const { currentUser, accessChecked } = useCurrentUser();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [sheetFilter, setSheetFilter] = useState("all");
  const [selectedUserEmail, setSelectedUserEmail] = useState("all");
  const [expandedSheets, setExpandedSheets] = useState({});
  const [showStats, setShowStats] = useState(false);
  const [selectedDetails, setSelectedDetails] = useState(null);
  const [detailsModalOpen, setDetailsModalOpen] = useState(false);
  const [manualAddOpen, setManualAddOpen] = useState(false);
  const [reportContact, setReportContact] = useState(null);
  const [notifySending, setNotifySending] = useState(false);
  const [archiveTab, setArchiveTab] = useState("active");
  const [reportStatusFilter, setReportStatusFilter] = useState("all");
  const [exportOpen, setExportOpen] = useState(false);

  const reportStatusOptions = [
    { value: "no_report", label: "Brak raportu" },
    { value: "interested", label: "Zainteresowany" },
    { value: "not_interested", label: "Niezainteresowany" },
    { value: "no_answer", label: "Brak odpowiedzi" },
    { value: "callback", label: "Do oddzwonienia" },
    { value: "meeting_scheduled", label: "Spotkanie umówione" },
    { value: "other", label: "Raport złożony (inny)" },
  ];

  const matchReportStatus = (contact) => {
    if (reportStatusFilter === "all") return true;
    const result = reportByKey[contact.contact_key]?.result || null;
    return reportStatusFilter === "no_report" ? !result : result === reportStatusFilter;
  };

  const isLeaderOrAdmin = currentUser?.role === "admin" || currentUser?.role === "hr_admin" || currentUser?.role === "group_leader" || currentUser?.role === "team_leader" || currentUser?.role === "structure_director";
  const isAdminOrGroupLeader = currentUser?.role === "admin" || currentUser?.role === "hr_admin" || currentUser?.role === "group_leader" || currentUser?.role === "structure_director";
  const canAssign = isLeaderOrAdmin;
  const canManageGroups = isAdminOrGroupLeader;

  // Dokładny klucz cache listy kontaktów z bazy — musi być identyczny w query i mutacjach
  const phoneContactsDBKey = ["phoneContactsDB", isLeaderOrAdmin, currentUser?.email];

  // Realtime (zdławiony): natychmiastowa reakcja na zmiany przypisań (także od innych liderów),
  // ale seria zdarzeń łączy się w jedno odświeżenie — nie blokuje UI.
  useEffect(() => {
    if (!accessChecked || !currentUser) return;
    let timer;
    const unsubscribe = base44.entities.PhoneContact.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        queryClient.invalidateQueries({ queryKey: ["phoneContactsDB"] });
      }, 600);
    });
    return () => { unsubscribe(); clearTimeout(timer); };
  }, [accessChecked, currentUser, queryClient]);

  const { data: allAllowedUsers = [] } = useQuery({
    queryKey: ["allowedUsers"],
    queryFn: () => base44.entities.AllowedUser.list(),
    enabled: accessChecked,
  });

  const { data: groups = [] } = useQuery({
    queryKey: ["groups"],
    queryFn: () => base44.entities.Group.list(),
    enabled: accessChecked && isLeaderOrAdmin,
  });

  const { data: sheetMappings = [] } = useQuery({
    queryKey: ["sheetMappings"],
    queryFn: () => base44.entities.SheetGroupMapping.list(),
    enabled: accessChecked && isLeaderOrAdmin,
  });

  const { data: phoneContactsFromDB = [], refetch: refetchDB } = useQuery({
    queryKey: ["phoneContactsDB", isLeaderOrAdmin, currentUser?.email],
    // Doradca pobiera tylko swoje kontakty — pełna lista tylko dla liderów/adminów.
    // Stronicowanie kursorowe: bez tego SDK zwraca maksymalnie 5000 rekordów
    // i starsze kontakty (spoza pierwszej strony) nie są doładowywane.
    queryFn: () => fetchAllEntityRecords(
      base44.entities.PhoneContact,
      "-created_date",
      500,
      isLeaderOrAdmin ? {} : { assigned_user_email: currentUser.email }
    ),
    enabled: accessChecked && !!currentUser,
    // Doradca: realtime (natychmiast) + odświeżanie co 8 s jako backup,
    // żeby przypisane kontakty pojawiały się dynamicznie bez ręcznego reloadu.
    refetchInterval: !isLeaderOrAdmin ? 8000 : false,
    refetchOnWindowFocus: true,
  });

  // Raporty z kontaktów telefonicznych — status per kontakt
  const { data: phoneReports = [] } = useQuery({
    queryKey: ["phoneContactReports", isLeaderOrAdmin, currentUser?.email],
    queryFn: () => isLeaderOrAdmin
      ? base44.entities.PhoneContactReport.list("-created_date")
      : base44.entities.PhoneContactReport.filter({ author_email: currentUser.email }, "-created_date"),
    enabled: accessChecked && !!currentUser,
  });

  // Mapa contact_key → najnowszy raport
  const reportByKey = useMemo(() => {
    const map = {};
    phoneReports.forEach(r => {
      if (r.contact_key && !map[r.contact_key]) map[r.contact_key] = r;
    });
    return map;
  }, [phoneReports]);

  const { data: rawContacts = [], isLoading, isFetching, refetch } = useQuery({
    queryKey: ["phoneContacts"],
    queryFn: () => base44.functions.invoke('getMeetingsFromSheets'),
    select: (response) => {
      const all = response.data?.phoneContacts || [];
      return all.filter(c =>
        !c.sheet?.toLowerCase().includes('spotkania') &&
        !c.sheet?.toLowerCase().includes('kontakt') &&
        !c.sheet?.toLowerCase().includes('ai bober')
      );
    },
    enabled: accessChecked && isLeaderOrAdmin,
    staleTime: 5 * 60 * 1000,
    refetchInterval: 5 * 60 * 1000,
  });

  // Ręcznie dodane kontakty (manual_*) z bazy
  const manualContacts = useMemo(() => {
    return phoneContactsFromDB.filter(c => c.contact_key?.startsWith("manual_")).map(c => ({
      ...c,
      // normalize pola dla spójności z rawContacts
      phone: c.phone || c.client_phone || "",
      address: c.address || c.client_address || "",
    }));
  }, [phoneContactsFromDB]);

  const currentUserGroupId = useMemo(() => {
    if (!currentUser) return null;
    if (currentUser.role === "admin" || currentUser.role === "hr_admin" || currentUser.role === "structure_director") return null;
    return currentUser.groupId || null;
  }, [currentUser]);

  const currentUserManagedGroupIds = useMemo(() => {
    if (!currentUser || currentUser.role !== "structure_director") return [];
    return currentUser.managedGroupIds || [];
  }, [currentUser]);

  const groupsForRow = useMemo(() => {
    if (!currentUser || currentUser.role !== "structure_director") return groups;
    return groups.filter(g => currentUserManagedGroupIds.includes(g.id));
  }, [currentUser, groups, currentUserManagedGroupIds]);

  const teamMemberEmails = useMemo(() => {
    if (!currentUser || currentUser.role !== "team_leader") return [];
    const myAllowedUser = allAllowedUsers.find(u => (u.data?.email || u.email) === currentUser.email);
    const managedIds = myAllowedUser?.managed_users || myAllowedUser?.data?.managed_users || [];
    const emails = allAllowedUsers
      .filter(u => managedIds.includes(u.id))
      .map(u => u.data?.email || u.email);
    emails.push(currentUser.email);
    return emails;
  }, [currentUser, allAllowedUsers]);

  // Scal rawContacts z danymi z bazy + dołącz ręcznie dodane
  // Mapa contact_key → rekord z bazy (jedno przejście zamiast szukania w pętli)
  const dbByKey = useMemo(() => {
    const map = new Map();
    phoneContactsFromDB.forEach(db => {
      if (db.contact_key) map.set(db.contact_key, db);
    });
    return map;
  }, [phoneContactsFromDB]);

  const contacts = useMemo(() => {
    if (!isLeaderOrAdmin) return [];
    const merged = rawContacts.map(c => {
      const dbRecord = dbByKey.get(c.contact_key);
      if (dbRecord) {
        return {
          ...c,
          id: dbRecord.id,
          assigned_user_email: dbRecord.assigned_user_email || c.assigned_user_email,
          assigned_user_name: dbRecord.assigned_user_name || c.assigned_user_name,
          assigned_group_id: dbRecord.assigned_group_id || c.assigned_group_id,
          assigned_group_name: dbRecord.assigned_group_name || c.assigned_group_name,
          is_archived: dbRecord.is_archived === true,
          archived_at: dbRecord.archived_at,
          archived_by_email: dbRecord.archived_by_email,
          archived_by_name: dbRecord.archived_by_name,
        };
      }
      return c;
    });
    // Dodaj ręcznie dodane i zapisane przypisane kontakty, których nie ma już w bieżącym wyniku arkusza
    const rawKeys = new Set(rawContacts.map(c => c.contact_key));
    phoneContactsFromDB.forEach(dbContact => {
      if (!rawKeys.has(dbContact.contact_key) && (dbContact.contact_key?.startsWith("manual_") || dbContact.assigned_user_email)) {
        merged.push({
          ...dbContact,
          phone: dbContact.phone || dbContact.client_phone || "",
          address: dbContact.address || dbContact.client_address || "",
        });
      }
    });
    return merged;
  }, [rawContacts, phoneContactsFromDB, dbByKey, manualContacts, isLeaderOrAdmin]);

  const upsertContact = async (contact, patch) => {
    const contactDetails = {
      contact_key: contact.contact_key,
      sheet: contact.sheet,
      client_name: contact.client_name,
      phone: contact.phone,
      address: contact.address,
      date: contact.date,
      agent: contact.agent,
      contact_date: contact.contact_date,
      contact_calendar: contact.contact_calendar,
      status: contact.status,
      comments: contact.comments,
      interview_data: contact.interview_data,
    };

    // Zawsze sprawdzaj bazę po contact_key — cache może być nieaktualny i tworzyłby duplikaty
    const existing = phoneContactsFromDB.find(db => db.contact_key === contact.contact_key)
      || (await base44.entities.PhoneContact.filter({ contact_key: contact.contact_key }))[0];
    if (existing) {
      return base44.entities.PhoneContact.update(existing.id, { ...contactDetails, ...patch });
    } else {
      return base44.entities.PhoneContact.create({
        ...contactDetails,
        ...patch,
      });
    }
  };

  const assignMutation = useMutation({
    mutationFn: ({ contact, email, name }) => upsertContact(contact, { assigned_user_email: email, assigned_user_name: name }),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["phoneContactsDB"] });
      const previousContacts = queryClient.getQueryData(phoneContactsDBKey) || [];
      queryClient.setQueryData(phoneContactsDBKey, (old = []) => {
        const exists = old.find(db => db.contact_key === variables.contact.contact_key);
        if (exists) {
          return old.map(db => db.contact_key === variables.contact.contact_key
            ? { ...db, assigned_user_email: variables.email, assigned_user_name: variables.name }
            : db
          );
        }
        return [...old, {
          ...variables.contact,
          contact_key: variables.contact.contact_key,
          assigned_user_email: variables.email,
          assigned_user_name: variables.name,
        }];
      });
      return { previousContacts };
    },
    onSuccess: (savedRecord, variables) => {
      queryClient.setQueryData(phoneContactsDBKey, (old = []) => {
        const exists = old.find(db => db.contact_key === variables.contact.contact_key);
        if (exists) {
          return old.map(db => db.contact_key === variables.contact.contact_key
            ? { ...db, ...savedRecord, assigned_user_email: variables.email, assigned_user_name: variables.name }
            : db
          );
        }
        return [...old, { ...savedRecord, contact_key: variables.contact.contact_key }];
      });
      if (variables.email) {
        const assignedAllowedUser = allAllowedUsers.find(u => (u.data?.email || u.email) === variables.email);
        const userGroupId = assignedAllowedUser?.data?.group_id || assignedAllowedUser?.group_id;
        const leaderRecipients = [];
        const assignedToId = assignedAllowedUser?.data?.assigned_to || assignedAllowedUser?.assigned_to;

        if (assignedToId) {
          const teamLeader = allAllowedUsers.find(u => u.id === assignedToId);
          const email = teamLeader?.data?.email || teamLeader?.email;
          if (email && email !== variables.email) leaderRecipients.push(email);
        }

        if (userGroupId) {
          const group = groups.find(g => g.id === userGroupId);
          const leaderIds = [...(group?.data?.group_leader_ids || group?.group_leader_ids || [])];
          const legacyId = group?.data?.group_leader_id || group?.group_leader_id;
          if (legacyId) leaderIds.push(legacyId);
          [...new Set(leaderIds)].forEach(id => {
            const leader = allAllowedUsers.find(u => u.id === id);
            const email = leader?.data?.email || leader?.email;
            if (email && email !== variables.email && !leaderRecipients.includes(email)) leaderRecipients.push(email);
          });
        }

        Promise.all([
          base44.entities.Notification.create({
            user_email: variables.email,
            type: "new_report",
            title: "📞 Nowy kontakt telefoniczny przypisany",
            message: `Masz nowy kontakt telefoniczny do obsłużenia: ${variables.contact.client_name}${variables.contact.phone ? " (" + variables.contact.phone + ")" : ""} z arkusza ${variables.contact.sheet}.`,
            is_read: false,
          }),
          ...leaderRecipients.map(email => base44.entities.Notification.create({
            user_email: email,
            type: "user_activity",
            title: "📞 Kontakt telefoniczny przypisany w Twoim zespole",
            message: `${variables.name} został przypisany do kontaktu telefonicznego z klientem ${variables.contact.client_name}${variables.contact.phone ? " (" + variables.contact.phone + ")" : ""} z arkusza ${variables.contact.sheet}.`,
            is_read: false,
          })),
        ]).catch(() => {});
      }
    },
    onError: (_error, _variables, context) => {
      if (context?.previousContacts) {
        queryClient.setQueryData(phoneContactsDBKey, context.previousContacts);
      }
    },
  });

  const assignGroupMutation = useMutation({
    mutationFn: ({ contact, groupId, groupName }) => upsertContact(contact, { assigned_group_id: groupId, assigned_group_name: groupName }),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: ["phoneContactsDB"] });
      const previousContacts = queryClient.getQueryData(phoneContactsDBKey) || [];
      queryClient.setQueryData(phoneContactsDBKey, (old = []) => {
        const exists = old.find(db => db.contact_key === variables.contact.contact_key);
        if (exists) {
          return old.map(db => db.contact_key === variables.contact.contact_key
            ? { ...db, assigned_group_id: variables.groupId, assigned_group_name: variables.groupName }
            : db
          );
        }
        return [...old, {
          ...variables.contact,
          contact_key: variables.contact.contact_key,
          assigned_group_id: variables.groupId,
          assigned_group_name: variables.groupName,
        }];
      });
      return { previousContacts };
    },
    onError: (_error, _variables, context) => {
      if (context?.previousContacts) {
        queryClient.setQueryData(phoneContactsDBKey, context.previousContacts);
      }
    },
    onSuccess: (savedRecord, variables) => {
      queryClient.setQueryData(phoneContactsDBKey, (old = []) => {
        const exists = old.find(db => db.contact_key === variables.contact.contact_key);
        if (exists) {
          return old.map(db => db.contact_key === variables.contact.contact_key
            ? { ...db, assigned_group_id: variables.groupId, assigned_group_name: variables.groupName }
            : db
          );
        }
        return [...old, { ...savedRecord, contact_key: variables.contact.contact_key }];
      });
      if (variables.groupId) {
        base44.functions.invoke("notifyGroupLeaderNewContacts", {
          groupId: variables.groupId,
          groupName: variables.groupName,
          clientName: variables.contact.client_name,
          phone: variables.contact.phone,
          sheet: variables.contact.sheet,
        }).catch(() => {});
      }
    },
  });

  const archiveContactMutation = useMutation({
    mutationFn: ({ contact, archived }) => upsertContact(contact, archived ? {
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
    onSuccess: () => refetchDB(),
  });

  // Handlowcy do przypisania – admin widzi wszystkich, group_leader widzi swoją grupę + siebie
  const salespeople = useMemo(() => {
    return allAllowedUsers
      .filter(u => {
        const role = u.data?.role || u.role;
        const uEmail = u.data?.email || u.email;
        if (currentUser?.role === "admin" || currentUser?.role === "hr_admin") {
          return role === "advisor" || role === "user" || role === "team_leader" || role === "group_leader";
        }
        if (currentUser?.role === "structure_director") {
          if (uEmail === currentUser.email) return true;
          if (role !== "advisor" && role !== "user" && role !== "team_leader" && role !== "group_leader") return false;
          const uGroupId = u.data?.group_id || u.group_id;
          return currentUserManagedGroupIds.includes(uGroupId);
        }
        if (currentUser?.role === "group_leader") {
          if (uEmail === currentUser.email) return true;
          if (role !== "advisor" && role !== "user" && role !== "team_leader" && role !== "group_leader") return false;
          const uGroupId = u.data?.group_id || u.group_id;
          return uGroupId === currentUserGroupId;
        }
        if (currentUser?.role === "team_leader") {
          if (role !== "advisor" && role !== "user" && role !== "team_leader" && role !== "group_leader") return false;
          const uGroupId = u.data?.group_id || u.group_id;
          return uGroupId === currentUserGroupId;
        }
        return false;
      })
      .map(u => ({
        email: u.data?.email || u.email,
        name: u.data?.name || u.name,
      }));
  }, [allAllowedUsers, currentUser, currentUserGroupId, currentUserManagedGroupIds]);

  const allSheetTabs = useMemo(() => [...new Set(contacts.map(c => c.sheet).filter(Boolean))].sort(), [contacts]);

  const availableContactUsers = useMemo(() => {
    return salespeople
      .filter(u => u.email)
      .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email, "pl"));
  }, [salespeople]);

  const visibleContacts = useMemo(() => {
    if (currentUser?.role === "admin" || currentUser?.role === "hr_admin") return contacts;
    if (currentUser?.role === "group_leader") {
      const myGroupId = currentUserGroupId;
      if (!myGroupId) return contacts;
      return contacts.filter(c => {
        const sheetMapping = sheetMappings.find(sm => sm.sheet_name === c.sheet);
        if (sheetMapping && sheetMapping.group_id === myGroupId) return true;
        if (c.assigned_group_id === myGroupId) return true;
        // Ręcznie dodane przez tego lidera
        if (c.contact_key?.startsWith("manual_") && c.assigned_user_email === currentUser.email) return true;
        return false;
      });
    }
    if (currentUser?.role === "team_leader") {
      return contacts.filter(c => {
        if (c.assigned_user_email && teamMemberEmails.includes(c.assigned_user_email)) return true;
        if (currentUserGroupId && c.assigned_group_id === currentUserGroupId) return true;
        if (!c.assigned_user_email && !c.assigned_group_id && currentUserGroupId) {
          const sheetMapping = sheetMappings.find(sm => sm.sheet_name === c.sheet);
          return sheetMapping?.group_id === currentUserGroupId;
        }
        return false;
      });
    }
    if (currentUser?.role === "structure_director") {
      return contacts.filter(c => {
        const sheetMapping = sheetMappings.find(sm => sm.sheet_name === c.sheet);
        if (sheetMapping && currentUserManagedGroupIds.includes(sheetMapping.group_id)) return true;
        if (c.assigned_group_id && currentUserManagedGroupIds.includes(c.assigned_group_id)) return true;
        if (c.assigned_user_email === currentUser.email) return true;
        return false;
      });
    }
    return contacts;
  }, [contacts, currentUser, currentUserGroupId, currentUserManagedGroupIds, sheetMappings, teamMemberEmails]);

  const filtered = useMemo(() => {
    return visibleContacts.filter(c => {
      const matchSearch = !search || Object.values(c).some(v => String(v || "").toLowerCase().includes(search.toLowerCase()));
      const matchSheet = sheetFilter === "all" || c.sheet === sheetFilter;
      const matchUser = selectedUserEmail === "all" || (selectedUserEmail === "unassigned" ? !c.assigned_user_email : c.assigned_user_email === selectedUserEmail);
      const isManual = c.contact_key?.startsWith("manual_");
      const isSavedAssigned = !!c.assigned_user_email;
      const matchStatus = isManual || isSavedAssigned || c.status === "Kontakt do doradcy" || c.status === "DWS";
      const matchArchive = archiveTab === "archived" ? c.is_archived === true : c.is_archived !== true;
      const matchReport = matchReportStatus(c);
      return matchSearch && matchSheet && matchUser && matchStatus && matchArchive && matchReport;
    });
  }, [visibleContacts, search, sheetFilter, selectedUserEmail, archiveTab, reportByKey, reportStatusFilter]);

  const archiveCounts = useMemo(() => ({
    active: visibleContacts.filter(c => c.is_archived !== true).length,
    archived: visibleContacts.filter(c => c.is_archived === true).length,
  }), [visibleContacts]);

  const sheetGroups = useMemo(() => {
    const bySheet = {};
    filtered.forEach(c => {
      const sheet = c.sheet || "Brak zakładki";
      const dateKey = c.contact_date || "no-date";
      if (!bySheet[sheet]) bySheet[sheet] = {};
      if (!bySheet[sheet][dateKey]) bySheet[sheet][dateKey] = [];
      bySheet[sheet][dateKey].push(c);
    });
    return Object.entries(bySheet).sort(([a], [b]) => a.localeCompare(b)).map(([sheet, byDate]) => ({
      sheet,
      dates: Object.entries(byDate).sort(([a], [b]) => a.localeCompare(b)).map(([date, items]) => ({ date, items })),
    }));
  }, [filtered]);

  // Liczba nieprzypisanych per arkusz
  const unassignedBySheet = useMemo(() => {
    const map = {};
    filtered.forEach(c => {
      const sheet = c.sheet || "Brak zakładki";
      if (!c.assigned_user_email) {
        map[sheet] = (map[sheet] || 0) + 1;
      }
    });
    return map;
  }, [filtered]);

  const toggleSheet = (sheet) => setExpandedSheets(prev => ({ ...prev, [sheet]: !prev[sheet] }));

  useEffect(() => {
    if (sheetGroups.length > 0) {
      setExpandedSheets(prev => {
        if (Object.keys(prev).length === 0) return { [sheetGroups[0].sheet]: true };
        return prev;
      });
    }
  }, [sheetGroups.length]);

  // Prefill z URL — auto-otwórz modal raportu dla konkretnego kontaktu (np. z ekranu blokady).
  // HashRouter: query po #/path?...
  useEffect(() => {
    if (isLeaderOrAdmin || !accessChecked || !currentUser) return;
    const hashPart = window.location.hash;
    const urlParams = new URLSearchParams(hashPart.includes('?') ? hashPart.split('?')[1] : window.location.search);
    const prefillKey = urlParams.get("prefill_contact_key");
    if (!prefillKey || reportContact) return;
    const match = phoneContactsFromDB.find(c => c.contact_key === prefillKey);
    if (match) setReportContact(match);
  }, [isLeaderOrAdmin, accessChecked, currentUser, phoneContactsFromDB, reportContact]);

  if (!accessChecked) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="w-7 h-7 border-4 border-green-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  // Zwykły doradca widzi swoje przypisane kontakty (bez pozycji starszych niż 30 dni)
  if (!isLeaderOrAdmin) {
    const myAllContacts = phoneContactsFromDB.filter(c =>
      c.assigned_user_email === currentUser?.email &&
      (!isOlderThanDays(parseDateStr(c.contact_date || c.date) || c.created_date) || !isOlderThanDays(c.updated_date))
    );
    const myArchiveCounts = {
      active: myAllContacts.filter(c => c.is_archived !== true).length,
      archived: myAllContacts.filter(c => c.is_archived === true).length,
    };
    const myStatusCounts = reportStatusOptions.reduce((acc, opt) => {
      acc[opt.value] = myAllContacts.filter(c =>
        opt.value === "no_report"
          ? !reportByKey[c.contact_key]?.result
          : reportByKey[c.contact_key]?.result === opt.value
      ).length;
      return acc;
    }, {});
    const myContacts = myAllContacts.filter(c =>
      (archiveTab === "archived" ? c.is_archived === true : c.is_archived !== true) &&
      matchReportStatus(c)
    );
    return (
      <div className="space-y-6">
        <PageHeader title="Moje kontakty telefoniczne" subtitle="Kontakty przypisane do Ciebie" />
        <div className="flex gap-2 flex-wrap">
          <Button
            size="sm"
            variant={archiveTab === "active" ? "default" : "outline"}
            onClick={() => setArchiveTab("active")}
            className={archiveTab === "active" ? "bg-green-600 hover:bg-green-700 text-white" : ""}
          >
            Aktywne ({myArchiveCounts.active})
          </Button>
          <Button
            size="sm"
            variant={archiveTab === "archived" ? "default" : "outline"}
            onClick={() => setArchiveTab("archived")}
            className={archiveTab === "archived" ? "bg-gray-700 hover:bg-gray-800 text-white" : ""}
          >
            Zarchiwizowane ({myArchiveCounts.archived})
          </Button>
        </div>

        <Select value={reportStatusFilter} onValueChange={setReportStatusFilter}>
          <SelectTrigger className="w-56 h-11">
            <SelectValue placeholder="Status raportu" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Wszystkie statusy ({myAllContacts.length})</SelectItem>
            {reportStatusOptions.map(opt => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label} ({myStatusCounts[opt.value] || 0})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {myContacts.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mb-4">
              <Phone className="w-8 h-8 text-gray-400" />
            </div>
            <h3 className="font-semibold text-gray-800 mb-1">Brak przypisanych kontaktów</h3>
            <p className="text-sm text-gray-500">Nie masz jeszcze żadnych przypisanych kontaktów telefonicznych.</p>
          </div>
        ) : (
          <div className="space-y-2">
            {myContacts.map((c, i) => (
              <div key={i} className="bg-white rounded-xl border border-gray-200 p-4">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-gray-900 text-sm">{c.client_name}</div>
                    {(c.phone || c.client_phone) && (
                      <a href={`tel:${c.phone || c.client_phone}`} className="text-xs text-green-600 hover:underline flex items-center gap-1 mt-1">
                        <Phone className="w-3 h-3" /> {c.phone || c.client_phone}
                      </a>
                    )}
                    {(c.address || c.client_address) && <div className="text-xs text-gray-500 mt-0.5">{c.address || c.client_address}</div>}
                    <div className="flex flex-wrap gap-1 mt-1">
                      {c.sheet && <Badge className="bg-blue-50 text-blue-700 border border-blue-200 text-[10px]">{c.sheet}</Badge>}
                      {c.assigned_group_name && (
                        <Badge className="bg-purple-50 text-purple-700 border border-purple-200 text-[10px]">Grupa: {c.assigned_group_name}</Badge>
                      )}
                      <ReportStatusBadge report={reportByKey[c.contact_key]} />
                    </div>
                    {(c.comments || c.agent) && (
                      <button
                        onClick={() => { setSelectedDetails({ agent: c.agent, comments: c.comments, interview_data: c.interview_data || {} }); setDetailsModalOpen(true); }}
                        className="mt-2 px-2 py-1 rounded text-xs bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors"
                      >
                        Szczegóły
                      </button>
                    )}
                  </div>
                  <div className="flex flex-row sm:flex-col flex-wrap gap-1.5 pt-2 sm:pt-0 border-t sm:border-t-0 border-gray-100 sm:shrink-0">
                    {archiveTab === "active" && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1 text-xs text-gray-700"
                        onClick={() => archiveContactMutation.mutate({ contact: c, archived: true })}
                      >
                        <Archive className="w-3 h-3" />
                        Ukryj
                      </Button>
                    )}
                    {archiveTab === "archived" && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="gap-1 text-xs text-green-700 border-green-200 hover:bg-green-50"
                        onClick={() => archiveContactMutation.mutate({ contact: c, archived: false })}
                      >
                        <ArchiveRestore className="w-3 h-3" />
                        Przywróć
                      </Button>
                    )}
                    <Button
                      variant="outline"
                      size="sm"
                      className="gap-1 text-xs"
                      onClick={() => setReportContact(c)}
                    >
                      <FileText className="w-3 h-3" />
                      Raport
                    </Button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        <DetailsModal open={detailsModalOpen} onOpenChange={setDetailsModalOpen} data={selectedDetails} />
        {reportContact && (
          <PhoneContactReportModal
            contact={reportContact}
            currentUser={currentUser}
            open={!!reportContact}
            onClose={() => { setReportContact(null); queryClient.invalidateQueries({ queryKey: ["phoneContactReports"] }); }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader title="Kontakt telefoniczny do doradcy" subtitle="Klienci zainteresowani kontaktem z doradcą – aktualizacja co 5 minut" />

      {currentUser?.role === "admin" && showStats && (
        <AssignmentStats onClose={() => setShowStats(false)} />
      )}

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

      <div className="flex flex-wrap gap-2 items-center">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
          <Input value={search} onChange={e => setSearch(e.target.value)} placeholder="Szukaj klienta, telefonu, adresu..." className="pl-10 h-11" />
        </div>

        {allSheetTabs.length > 0 && (
          <Select value={sheetFilter} onValueChange={setSheetFilter}>
            <SelectTrigger className="w-52 h-11">
              <SelectValue placeholder="Wszystkie arkusze" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Wszystkie arkusze ({contacts.length})</SelectItem>
              {allSheetTabs.map(sheet => (
                <SelectItem key={sheet} value={sheet}>{sheet} ({contacts.filter(c => c.sheet === sheet).length})</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}

        <Select value={selectedUserEmail} onValueChange={setSelectedUserEmail}>
          <SelectTrigger className="w-60 h-11">
            <SelectValue placeholder="Wybierz doradcę" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Wszyscy doradcy</SelectItem>
            <SelectItem value="unassigned">Nieprzypisane</SelectItem>
            {availableContactUsers.map(user => (
              <SelectItem key={user.email} value={user.email}>{user.name} ({user.email})</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={reportStatusFilter} onValueChange={setReportStatusFilter}>
          <SelectTrigger className="w-56 h-11">
            <SelectValue placeholder="Status raportu" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Wszystkie statusy ({visibleContacts.length})</SelectItem>
            {reportStatusOptions.map(opt => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label} ({opt.value === "no_report"
                  ? visibleContacts.filter(c => !reportByKey[c.contact_key]?.result).length
                  : visibleContacts.filter(c => reportByKey[c.contact_key]?.result === opt.value).length})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button onClick={() => { refetch(); refetchDB(); }} variant="outline" className="gap-2 h-11" disabled={isFetching}>
          <RefreshCw className={`w-4 h-4 ${isFetching ? "animate-spin" : ""}`} />
          Odśwież
        </Button>

        <Button
          onClick={() => setExportOpen(true)}
          variant="outline"
          className="gap-2 h-11 border-green-300 text-green-700 hover:bg-green-50"
        >
          <Download className="w-4 h-4" />
          Eksport Excel
        </Button>

        <Button
          onClick={() => setManualAddOpen(true)}
          variant="outline"
          className="gap-2 h-11 border-green-300 text-green-700 hover:bg-green-50"
        >
          <Plus className="w-4 h-4" />
          Dodaj ręcznie
        </Button>

        {isAdminOrGroupLeader && filtered.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            className="gap-2 h-11 border-orange-200 text-orange-600 hover:bg-orange-50"
            disabled={notifySending}
            onClick={async () => {
              setNotifySending(true);
              const groupId = currentUser.role === "group_leader" ? currentUserGroupId : null;
              if (groupId) {
                const g = groups.find(gr => gr.id === groupId);
                await base44.functions.invoke("notifyGroupLeaderNewContacts", { groupId, groupName: g?.name || "", bulkMode: true });
              } else {
                for (const g of groups) {
                  await base44.functions.invoke("notifyGroupLeaderNewContacts", { groupId: g.id, groupName: g.name, bulkMode: true });
                }
              }
              setNotifySending(false);
              alert("Powiadomienia zostały wysłane!");
            }}
          >
            <Bell className={`w-4 h-4 ${notifySending ? "animate-pulse" : ""}`} />
            {notifySending ? "Wysyłanie..." : "Wyślij powiadomienia"}
          </Button>
        )}

        {currentUser?.role === "admin" && (
          <Button
            variant={showStats ? "default" : "outline"}
            size="sm"
            className="gap-2 h-11"
            onClick={() => setShowStats(p => !p)}
          >
            <BarChart2 className="w-4 h-4" />
            Statystyki
          </Button>
        )}
      </div>

      <div className="text-sm text-gray-500">
        Pokazano <span className="font-semibold text-gray-800">{filtered.length}</span> kontaktów
        {selectedUserEmail !== "all" && (
          <span> dla <span className="font-semibold text-gray-800">{selectedUserEmail === "unassigned" ? "nieprzypisanych" : (availableContactUsers.find(u => u.email === selectedUserEmail)?.name || selectedUserEmail)}</span></span>
        )}
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {[1, 2, 3].map(i => (
            <div key={i} className="bg-white rounded-xl border border-gray-200 p-5 animate-pulse">
              <div className="h-4 bg-gray-200 rounded w-1/3 mb-2" />
              <div className="h-3 bg-gray-100 rounded w-2/3" />
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mb-4">
            <Phone className="w-8 h-8 text-gray-400" />
          </div>
          <h3 className="font-semibold text-gray-800 mb-1">Brak kontaktów</h3>
          <p className="text-sm text-gray-500 max-w-sm">Brak klientów zainteresowanych kontaktem z doradcą w arkuszu.</p>
        </div>
      ) : (
        <div className="space-y-3">
          {sheetGroups.map(({ sheet, dates }) => {
            const isOpen = expandedSheets[sheet] ?? false;
            const total = dates.reduce((acc, d) => acc + d.items.length, 0);
            const unassigned = unassignedBySheet[sheet] || 0;
            return (
              <div key={sheet} className="border border-gray-200 rounded-xl overflow-hidden bg-white">
                <button
                  onClick={() => toggleSheet(sheet)}
                  className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-semibold text-gray-800 text-sm">{sheet}</span>
                    <Badge className="bg-blue-50 text-blue-700 border border-blue-200 text-[10px]">{total} kontaktów</Badge>
                    {unassigned > 0 && (
                      <Badge className="bg-red-50 text-red-700 border border-red-200 text-[10px]">
                        {unassigned} nieprzypisanych
                      </Badge>
                    )}
                  </div>
                  {isOpen ? <ChevronUp className="w-4 h-4 text-gray-500" /> : <ChevronDown className="w-4 h-4 text-gray-500" />}
                </button>

                <AnimatePresence>
                  {isOpen && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.2 }}
                    >
                      <div className="p-3 space-y-4">
                        {dates.map(({ date, items }) => (
                          <div key={date}>
                            <div className="flex items-center gap-2 mb-2 px-1">
                              <span className="text-xs font-semibold text-gray-600 uppercase tracking-wide">
                                {date !== "no-date" ? formatDateLabel(items[0].contact_calendar || date) : "Brak daty"}
                              </span>
                              <div className="flex-1 h-px bg-gray-200" />
                              <Badge variant="outline" className="text-[10px] text-gray-500">{items.length}</Badge>
                            </div>
                            <div className="space-y-2">
                              {items.map((contact, i) => (
                                <ContactRow
                                  key={contact.contact_key || i}
                                  contact={contact}
                                  report={reportByKey[contact.contact_key]}
                                  canAssign={canAssign}
                                  canManageGroups={canManageGroups}
                                  salespeople={salespeople}
                                  groups={groupsForRow}
                                  currentUser={currentUser}
                                  assignMutation={assignMutation}
                                  assignGroupMutation={assignGroupMutation}
                                  onShowDetails={(data) => { setSelectedDetails(data); setDetailsModalOpen(true); }}
                                  onShowReport={(c) => setReportContact(c)}
                                  onArchive={(c, archived) => archiveContactMutation.mutate({ contact: c, archived })}
                                  archiveTab={archiveTab}
                                />
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      )}

      <DetailsModal open={detailsModalOpen} onOpenChange={setDetailsModalOpen} data={selectedDetails} />

      <PhoneContactsExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        contacts={visibleContacts}
        reportByKey={reportByKey}
        salespeople={availableContactUsers}
      />

      <ManualAddModal
        open={manualAddOpen}
        onClose={() => setManualAddOpen(false)}
        currentUser={currentUser}
        onContactAdded={() => {
          queryClient.invalidateQueries({ queryKey: ["phoneContactsDB"] });
          refetchDB();
        }}
      />

      {reportContact && (
        <PhoneContactReportModal
          contact={reportContact}
          currentUser={currentUser}
          open={!!reportContact}
          onClose={() => { setReportContact(null); queryClient.invalidateQueries({ queryKey: ["phoneContactReports"] }); }}
        />
      )}
    </div>
  );
}

function PhoneContactsPage() {
  return (
    <SoftErrorBoundary>
      <PhoneContacts />
    </SoftErrorBoundary>
  );
}

export default PhoneContactsPage;

function ContactRow({ contact, report, canAssign, canManageGroups, salespeople, groups, currentUser, assignMutation, assignGroupMutation, onShowDetails, onShowReport, onArchive, archiveTab }) {
  // Dyrektor struktury może rozdzielać nieprzypisane kontakty z zarządzanych grup
  // oraz przekazywać dalej kontakty przypisane do niego.
  const directorCanReassign = currentUser?.role !== "structure_director" || !contact.assigned_user_email || contact.assigned_user_email === currentUser.email;
  const effectiveCanAssign = canAssign && directorCanReassign;
  const effectiveCanManageGroups = canManageGroups && directorCanReassign;
  return (
    <div className="bg-gray-50 rounded-lg p-3 border border-gray-100">
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-medium text-gray-800 text-sm break-words">{contact.client_name}</div>
          {contact.phone && (
            <a href={`tel:${contact.phone}`} className="text-xs text-green-600 hover:underline flex items-center gap-1 mt-0.5">
              <Phone className="w-3 h-3" /> {contact.phone}
            </a>
          )}
          {contact.address && <div className="text-xs text-gray-500 mt-0.5">{contact.address}</div>}
          {contact.status && !contact.contact_key?.startsWith("manual_") && (
            <Badge className="mt-1 bg-orange-50 text-orange-700 border-orange-200 text-[10px]">{contact.status}</Badge>
          )}
          {contact.contact_key?.startsWith("manual_") && (
            <Badge className="mt-1 bg-green-50 text-green-700 border-green-200 text-[10px]">Ręcznie dodany</Badge>
          )}
          {report && (
            <div className="mt-1">
              <ReportStatusBadge report={report} />
            </div>
          )}
        </div>

        <div className="flex gap-1.5 flex-wrap items-center pt-2 sm:pt-0 border-t sm:border-t-0 border-gray-200 sm:shrink-0 sm:justify-end sm:max-w-[55%]">
          {archiveTab === "active" && (
            <button
              onClick={() => onArchive(contact, true)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors flex items-center gap-1"
            >
              <Archive className="w-3 h-3" />
              Ukryj
            </button>
          )}

          {archiveTab === "archived" && (
            <button
              onClick={() => onArchive(contact, false)}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-green-50 text-green-700 hover:bg-green-100 transition-colors flex items-center gap-1"
            >
              <ArchiveRestore className="w-3 h-3" />
              Przywróć
            </button>
          )}

          {/* Przycisk szczegółów */}
          {(contact.comments || contact.agent) && (
            <button
              onClick={() => onShowDetails({ agent: contact.agent, comments: contact.comments, interview_data: contact.interview_data || {} })}
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-blue-50 text-blue-600 hover:bg-blue-100 transition-colors"
            >
              Szczegóły
            </button>
          )}

          {/* Przycisk raportu */}
          <button
            onClick={() => onShowReport(contact)}
            className="px-2.5 py-1.5 rounded-lg text-xs font-medium bg-green-50 text-green-700 hover:bg-green-100 transition-colors flex items-center gap-1"
          >
            <FileText className="w-3 h-3" />
            Raport
          </button>

          {/* Przypisanie doradcy */}
          {contact.assigned_user_email ? (
            <div className="flex items-center gap-1.5 bg-green-50 rounded-lg px-2 py-1">
              <User className="w-3 h-3 text-green-600" />
              <div className="flex flex-col leading-none">
                <span className="text-xs font-medium text-green-700">{contact.assigned_user_name || contact.assigned_user_email}</span>
                <span className="text-[10px] text-green-500">{contact.assigned_user_email}</span>
              </div>
              {effectiveCanAssign && (
                <button
                  onClick={() => assignMutation.mutate({ contact, email: "", name: "" })}
                  className="ml-1 text-gray-400 hover:text-red-500 text-xs"
                >×</button>
              )}
            </div>
          ) : (
            effectiveCanAssign && (
              <Select onValueChange={(val) => {
                const sp = salespeople.find(s => s.email === val);
                if (sp) assignMutation.mutate({ contact, email: sp.email, name: sp.name });
              }}>
                <SelectTrigger className="h-8 text-xs min-w-[160px]">
                  <SelectValue placeholder="Przypisz doradcę" />
                </SelectTrigger>
                <SelectContent>
                  {salespeople.map(sp => (
                    <SelectItem key={sp.email} value={sp.email}>
                      <div className="flex flex-col leading-tight">
                        <span>{sp.name}</span>
                        <span className="text-[10px] text-gray-400">{sp.email}</span>
                      </div>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )
          )}

          {/* Przypisanie grupy */}
          {effectiveCanManageGroups && (
            <>
              {contact.assigned_group_id ? (
                <div className="flex items-center gap-1.5 bg-blue-50 rounded-lg px-2 py-1">
                  <span className="text-xs font-medium text-blue-700">{contact.assigned_group_name}</span>
                  <button
                    onClick={() => assignGroupMutation.mutate({ contact, groupId: "", groupName: "" })}
                    className="ml-1 text-gray-400 hover:text-red-500 text-xs"
                  >×</button>
                </div>
              ) : (
                <Select onValueChange={(val) => {
                  const g = groups.find(gr => gr.id === val);
                  if (g) assignGroupMutation.mutate({ contact, groupId: g.id, groupName: g.name });
                }}>
                  <SelectTrigger className="h-8 text-xs min-w-[140px]">
                    <SelectValue placeholder="Przypisz grupę" />
                  </SelectTrigger>
                  <SelectContent>
                    {groups.map(g => (
                      <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
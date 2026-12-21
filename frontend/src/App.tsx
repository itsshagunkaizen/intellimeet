import { useEffect, useCallback, useState } from "react";
import {
  LayoutDashboard, Video, CalendarDays, FileText,
  Sparkles, Settings, Bell, Search, Plus,
  Clock3, Users, ArrowRight, NotebookPen,
  LogOut, X, Link2, Menu, Download, RefreshCw
} from "lucide-react";

import AuthGate, { type User } from "./AuthGate";
import MeetingRoom from "./MeetingRoom";
import { meetingApi, exportNotes, type MeetingRecord } from "./meetingApi";

import "./index.css";
import "./dashboard.css";

const navigation = [
  { name: "Overview", icon: LayoutDashboard },
  { name: "Meetings", icon: Video },
  { name: "Calendar", icon: CalendarDays },
  { name: "Meeting Notes", icon: NotebookPen },
  { name: "AI Assistant", icon: Sparkles },
  { name: "Settings", icon: Settings }
];

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
}

function durationLabel(seconds: number) {
  if (!seconds) return "—";
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

function Workspace({
  user,
  logout
}: {
  user: User;
  logout: () => void;
}) {
  const [page, setPage] = useState("Overview");
  const [meetings, setMeetings] = useState<MeetingRecord[]>([]);
  const [room, setRoom] = useState<{ code: string; title: string } | null>(() => {
    const invited = new URLSearchParams(window.location.search).get("room");

    return invited && /^[a-zA-Z0-9_-]{1,64}$/.test(invited)
      ? { code: invited, title: "Invited meeting" }
      : null;
  });
  const [modal, setModal] = useState("");
  const [title, setTitle] = useState("");
  const [date, setDate] = useState("");
  const [code, setCode] = useState("");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<MeetingRecord | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [online, setOnline] = useState(false);
  const [mobile, setMobile] = useState(false);

  const initials = user.name.split(" ")
    .map(part => part[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  const refresh = useCallback(async () => {
    try {
      setMeetings(await meetingApi.list());
      setOnline(true);
    } catch {
      setOnline(false);
    }
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);

    if (url.searchParams.has("room")) {
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url.toString());
    }

    void refresh();

    const interval = window.setInterval(() => void refresh(), 3000);

    return () => window.clearInterval(interval);
  }, [refresh]);

  function openMeeting(record: MeetingRecord) {
    setSelected(record);
    setNote(record.notes || "");
  }

  async function scheduleMeeting() {
    setError("");

    try {
      await meetingApi.schedule(title, new Date(date).toISOString());

      setModal("");
      setTitle("");
      setDate("");

      await refresh();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to schedule");
    }
  }

  async function saveHistoryNote() {
    if (!selected) return;

    try {
      const updated = await meetingApi.saveNotes(selected.room_code, note);
      setSelected(updated);
      setError("");
      await refresh();
    } catch {
      setError("Unable to save notes");
    }
  }

  async function instantMeeting() {
    try {
      const meeting = await meetingApi.instant();

      setRoom({
        code: meeting.room_code,
        title: meeting.title
      });
    } catch {
      setError("Unable to create meeting");
      setModal("Meeting error");
    }
  }

  const scheduled = meetings.filter(m => m.status === "Scheduled");
  const completed = meetings.filter(m => m.status === "Completed");
  const ongoing = meetings.filter(m => m.status === "In progress");
  const withNotes = meetings.filter(m => m.notes.trim());

  const visibleMeetings = (
    page === "Calendar" ? scheduled :
    page === "Meeting Notes" ? withNotes :
    meetings
  ).filter(m => m.title.toLowerCase().includes(search.toLowerCase()));

  const metrics = [
    { label: "Scheduled", value: scheduled.length, icon: CalendarDays },
    { label: "In progress", value: ongoing.length, icon: Video },
    { label: "Completed", value: completed.length, icon: FileText },
    { label: "Saved notes", value: withNotes.length, icon: NotebookPen }
  ];

  if (room) {
    return <MeetingRoom
      code={room.code}
      recordTitle={room.title}
      defaultName={user.name}
      onLeave={() => {
        setRoom(null);
        setPage("Meetings");
        const url = new URL(window.location.href);

    if (url.searchParams.has("room")) {
      url.searchParams.delete("room");
      window.history.replaceState({}, "", url.toString());
    }

    void refresh();
      }}
    />;
  }

  return (
    <div className="shell dashboard-v2">
      <aside className={`sidebar ${mobile ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-icon"><Video size={23}/></div>
          <span>intelli<span className="accent">meet</span>.</span>
        </div>

        <div className="workspace">
          <div className="workspace-icon">{initials}</div>
          <div>
            <strong>Personal workspace</strong>
            <small>{user.name}</small>
          </div>
        </div>

        <nav>
          {navigation.map(({ name, icon: Icon }) => (
            <button key={name}
              className={`nav-item ${page === name ? "active" : ""}`}
              onClick={() => {
                setPage(name);
                setSearch("");
                setMobile(false);
              }}>
              <Icon size={19}/>{name}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button className="nav-item" onClick={logout}>
            <LogOut size={19}/> Sign out
          </button>
          <div className="profile">
            <div className="avatar">{initials}</div>
            <div><strong>{user.name}</strong><small>{user.email}</small></div>
          </div>
        </div>
      </aside>

      <main>
        <header>
          <div className="header-left">
            <button className="icon-btn mobile-menu"
              onClick={() => setMobile(!mobile)}><Menu/></button>
            <span className="breadcrumb">Workspace / <strong>{page}</strong></span>
          </div>

          <div className="header-right">
            <div className="search">
              <Search size={17}/>
              <input placeholder="Search meetings..."
                value={search}
                onChange={e => {
                  setSearch(e.target.value);
                  if (e.target.value) setPage("Meetings");
                }}/>
            </div>
            <button className="icon-btn" aria-label="Notifications"
              onClick={() => setModal("Notifications")}><Bell size={19}/></button>
            <div className="avatar small">{initials}</div>
          </div>
        </header>

        <div className="content">
          {page === "Overview" && <>
            <div className="welcome">
              <div>
                <p className="eyebrow">YOUR WORKSPACE</p>
                <h1>Hello, {user.name.split(" ")[0]}.</h1>
                <p>{new Date().toLocaleDateString(undefined, {
                  weekday: "long", month: "long", day: "numeric"
                })}</p>
              </div>
              <div className="dashboard-online">
                <span className={online ? "online-dot" : "offline-dot"}/>
                {online ? "Connected" : "Server offline"}
                <button className="icon-btn" title="Refresh" onClick={refresh}>
                  <RefreshCw size={15}/>
                </button>
              </div>
            </div>

            <section className="dashboard-hero">
              <div>
                <h2>Bring your team together.</h2>
                <p>Start, join or schedule your next meeting.</p>

                <div className="actions">
                  <button className="primary" onClick={instantMeeting}>
                    <Video size={18}/> New meeting
                  </button>
                  <button className="secondary" onClick={() => setModal("Join meeting")}>
                    <Link2 size={17}/> Join meeting
                  </button>
                  <button className="secondary" onClick={() => setModal("Schedule meeting")}>
                    <Plus size={18}/> Schedule
                  </button>
                </div>
              </div>
              <div className="hero-symbol"><Video size={70}/></div>
            </section>

            <div className="stats">
              {metrics.map(({ label, value, icon: Icon }) => (
                <div className="stat" key={label}>
                  <div className="stat-icon"><Icon size={21}/></div>
                  <h3>{String(value).padStart(2,"0")}</h3>
                  <p>{label}</p>
                </div>
              ))}
            </div>

            <section className="upcoming-section">
              <div className="section-heading">
                <h2>Upcoming meetings</h2>
                <button className="secondary" onClick={() => setPage("Calendar")}>
                  Calendar <ArrowRight size={15}/>
                </button>
              </div>

              {!scheduled.length && <p className="empty-state">
                No meetings scheduled.
                <button onClick={() => setModal("Schedule meeting")}>Schedule a meeting</button>
              </p>}

              {scheduled.slice(0,3).map(m => (
                <div className="upcoming-row" key={m.id}>
                  <div className="meeting-icon"><CalendarDays size={20}/></div>
                  <div className="meeting-name">
                    <strong>{m.title}</strong>
                    <small>{dateLabel(m.scheduled_at)}</small>
                  </div>
                  <button className="primary" onClick={() =>
                    setRoom({ code: m.room_code, title: m.title })}>
                    Join
                  </button>
                </div>
              ))}
            </section>
          </>}

          {["Overview","Meetings","Calendar","Meeting Notes"].includes(page) &&
            <section className="meeting-section">
              <div className="section-heading">
                <div>
                  <h2>{page === "Overview" ? "Meeting history" : page}</h2>
                  <p>{visibleMeetings.length} meetings</p>
                </div>
                <button className="secondary"
                  onClick={() => page === "Overview" ? setPage("Meetings") : setModal("Schedule meeting")}>
                  {page === "Overview" ? "View all" : "Schedule"}
                  <ArrowRight size={15}/>
                </button>
              </div>

              {!visibleMeetings.length && <div className="empty-state">
                <Video size={30}/>
                <p>No meetings to display yet.</p>
              </div>}

              {(page === "Overview" ? visibleMeetings.slice(0,5) : visibleMeetings)
                .map(m => (
                  <button className="meeting-row" key={m.id}
                    onClick={() => openMeeting(m)}>
                    <div className="meeting-icon">
                      {m.notes ? <NotebookPen size={21}/> : <Video size={21}/>}
                    </div>
                    <div className="meeting-name">
                      <strong>{m.title}</strong>
                      <small>{dateLabel(m.started_at || m.scheduled_at || m.created_at)}</small>
                    </div>
                    <div className="meeting-meta"><Clock3 size={15}/>{durationLabel(m.duration_seconds)}</div>
                    <div className="meeting-meta"><Users size={15}/>{m.participants}</div>
                    <span className={`status ${m.status !== "Completed" ? "scheduled" : ""}`}>{m.status}</span>
                    <ArrowRight size={17}/>
                  </button>
                ))}
            </section>
          }

          {page === "AI Assistant" && <div className="empty-page">
            <Sparkles size={35}/>
            <h1>Intelli AI</h1>
            <p>AI integration will be enabled in a later phase.</p>
          </div>}

          {page === "Settings" && <div className="meeting-section account-settings">
            <h2>My account</h2>
            <div className="avatar">{initials}</div>
            <p>{user.name}</p>
            <p>{user.email}</p>
            <button className="secondary" onClick={logout}>Sign out</button>
          </div>}
        </div>
      </main>

      {(modal || selected) && <div className="overlay"
        onClick={() => {setModal("");setSelected(null);setError("");}}>
        <div className="dialog history-dialog" onClick={e => e.stopPropagation()}>
          <button className="icon-btn close" onClick={() => {
            setModal("");setSelected(null);setError("");
          }}><X size={20}/></button>

          {selected ? <>
            <h2>{selected.title}</h2>
            <p>{dateLabel(selected.started_at || selected.scheduled_at)}</p>
            <p>{selected.status} · {durationLabel(selected.duration_seconds)}</p>

            <label className="notes-label">Meeting notes</label>

            <textarea className="history-notes" value={note}
              maxLength={30000}
              onChange={e => setNote(e.target.value)}
              placeholder="No notes yet. Add meeting notes here."/>

            <div className="actions">
              <button className="primary" onClick={saveHistoryNote}>Save notes</button>
              <button className="secondary"
                onClick={() => exportNotes(selected.title,note)}>
                <Download size={17}/> Export
              </button>

              {selected.status !== "Completed" &&
                <button className="secondary"
                  onClick={() => {
                    setRoom({ code: selected.room_code, title: selected.title });
                    setSelected(null);
                  }}>Join meeting</button>}
            </div>
          </> : <>
            <h2>{modal}</h2>

            {modal === "Schedule meeting" ? <form onSubmit={e => {
              e.preventDefault();
              void scheduleMeeting();
            }}>
              <label>Meeting title</label>
              <input value={title} onChange={e => setTitle(e.target.value)} required/>
              <label>Date and time</label>
              <input type="datetime-local" value={date}
                onChange={e => setDate(e.target.value)} required/>
              <button className="primary" type="submit">Schedule</button>
            </form> : modal === "Join meeting" ? <form onSubmit={e => {
              e.preventDefault();
              setRoom({ code: code.trim(), title: "Joined meeting" });
              setModal("");
              setCode("");
            }}>
              <label>Meeting code</label>
              <input value={code} onChange={e => setCode(e.target.value)}
                pattern="[a-zA-Z0-9_-]{1,64}" required/>
              <button className="primary" type="submit">Join</button>
            </form> : <p>No new notifications.</p>}
          </>}

          {error && <p className="auth-error">{error}</p>}
        </div>
      </div>}
    </div>
  );
}

export default function App() {
  return <AuthGate>
    {(user, logout) => <Workspace user={user} logout={logout}/>}
  </AuthGate>;
}


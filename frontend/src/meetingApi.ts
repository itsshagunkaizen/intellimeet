import { API_BASE } from "./deploymentConfig";
export type MeetingRecord = {
  id: number;
  room_code: string;
  title: string;
  status: string;
  created_at: string;
  scheduled_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  duration_seconds: number;
  participants: number;
  notes: string;
};

const BASE = `${API_BASE}/api/meetings`;

async function request<T>(path = "", init: RequestInit = {}): Promise<T> {
  const token = sessionStorage.getItem("intellimeet_session");
  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token || ""}`,
      ...init.headers
    }
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.detail || "Meeting service unavailable");
  }

  return response.json();
}

export const meetingApi = {
  instant: () => request<{ room_code: string; title: string }>("/instant", {
    method: "POST"
  }),
  list: () => request<MeetingRecord[]>(),

  schedule: (title: string, scheduled_at: string) =>
    request<MeetingRecord>("/schedule", {
      method: "POST",
      body: JSON.stringify({ title, scheduled_at })
    }),

  join: (code: string, title: string) =>
    request<MeetingRecord>(`/${encodeURIComponent(code)}/join`, {
      method: "POST",
      body: JSON.stringify({ title })
    }),

  saveNotes: (code: string, notes: string) =>
    request<MeetingRecord>(`/${encodeURIComponent(code)}/notes`, {
      method: "PATCH",
      body: JSON.stringify({ notes })
    }),

  leave: (code: string, notes: string, participants: number) =>
    request<MeetingRecord>(`/${encodeURIComponent(code)}/leave`, {
      method: "POST",
      body: JSON.stringify({ notes, participants })
    })
};

export function exportNotes(title: string, notes: string) {
  const blob = new Blob([`${title}\n\n${notes}`], {
    type: "text/plain;charset=utf-8"
  });

  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${title.replace(/[^a-zA-Z0-9_-]/g, "_")}-notes.txt`;
  link.click();

  window.setTimeout(() => URL.revokeObjectURL(url), 500);
}



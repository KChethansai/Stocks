import axios from 'axios'

const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:4000').replace(/\/+$/, '')

export async function sendChatMessage({ sessionId = null, message, contextSymbol = null }) {
  const { data } = await axios.post(
    `${API_BASE}/chat-api/message`,
    { sessionId, message, contextSymbol },
    { withCredentials: true }
  )
  return data
}

export async function fetchChatSessions() {
  const { data } = await axios.get(`${API_BASE}/chat-api/sessions`, {
    withCredentials: true
  })
  return data.sessions || []
}

export async function fetchChatSession(id) {
  const { data } = await axios.get(`${API_BASE}/chat-api/sessions/${id}`, {
    withCredentials: true
  })
  return data.session
}

export async function deleteChatSession(id) {
  const { data } = await axios.delete(`${API_BASE}/chat-api/sessions/${id}`, {
    withCredentials: true
  })
  return data
}

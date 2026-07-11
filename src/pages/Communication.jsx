import { useState, useEffect, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { getProfile, PROFILES } from '../lib/profiles'
import { format } from 'date-fns'
import { fr } from 'date-fns/locale'

const PIN_DURATIONS = [
  { label: '1j', hours: 24 },
  { label: '3j', hours: 72 },
  { label: '7j', hours: 168 },
  { label: '30j', hours: 720 },
]

export default function Communication({ userId }) {
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(true)
  const [pinPicker, setPinPicker] = useState(null)
  const [search, setSearch] = useState('')
  const [showSearch, setShowSearch] = useState(false)
  const bottomRef = useRef(null)

  useEffect(() => {
    fetchMessages()
    const ch = supabase.channel('msg-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, fetchMessages)
      .subscribe()
    return () => supabase.removeChannel(ch)
  }, [])

  useEffect(() => {
    if (!showSearch) bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, showSearch])

  async function fetchMessages() {
    const { data } = await supabase.from('messages').select('*').order('created_at', { ascending: true })
    if (data) setMessages(data)
    setLoading(false)
  }

  async function sendMessage() {
    if (!input.trim()) return
    await supabase.from('messages').insert({
      user_id: userId,
      texte: input.trim(),
    })
    setInput('')
  }

  async function pinMessage(msg, hours) {
    await supabase.from('messages').update({
      pinned: true,
      pin_duration_hours: hours,
      pin_started_at: new Date().toISOString()
    }).eq('id', msg.id)
    setPinPicker(null)
  }

  async function unpinMessage(msg) {
    await supabase.from('messages').update({
      pinned: false, pin_duration_hours: null, pin_started_at: null
    }).eq('id', msg.id)
  }

  async function deleteMessage(id) {
    await supabase.from('messages').delete().eq('id', id)
  }

  const filtered = search.trim()
    ? messages.filter(m =>
        m.texte.toLowerCase().includes(search.toLowerCase()) ||
        getProfile(m.user_id).name.toLowerCase().includes(search.toLowerCase())
      )
    : messages

  // Group messages by date
  const grouped = []
  let lastDateKey = ''
  for (const m of filtered) {
    const dateKey = m.created_at ? format(new Date(m.created_at), 'yyyy-MM-dd') : 'unknown'
    if (dateKey !== lastDateKey) {
      grouped.push({ type: 'date', key: dateKey, label: m.created_at ? format(new Date(m.created_at), 'EEEE d MMMM', { locale: fr }) : '' })
      lastDateKey = dateKey
    }
    grouped.push({ type: 'msg', ...m })
  }

  if (loading) return <div className="p-6 text-center text-gray-400">Chargement…</div>

  return (
    <div className="flex flex-col page-enter" style={{ height: 'calc(100vh - 110px)' }}>
      {/* Header */}
      <div className="px-4 py-3 flex items-center justify-between border-b border-stone-100 bg-white">
        <h2 className="text-base font-semibold text-gray-800">Messages</h2>
        <button onClick={() => { setShowSearch(!showSearch); setSearch('') }}
          className="w-8 h-8 flex items-center justify-center rounded-full text-gray-400 active:bg-stone-100">
          {showSearch ? '✕' : '🔍'}
        </button>
      </div>

      {showSearch && (
        <div className="px-4 py-2 border-b border-stone-100 bg-white">
          <input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Rechercher dans les messages…" autoFocus
            className="w-full border border-stone-200 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-nid-accent" />
        </div>
      )}

      {/* Messages list */}
      <div className="flex-1 overflow-y-auto px-4 py-3 space-y-1">
        {grouped.map((item, i) => {
          if (item.type === 'date') {
            return (
              <div key={item.key} className="text-center my-3">
                <span className="text-xs text-gray-400 bg-stone-100 px-3 py-1 rounded-full">{item.label}</span>
              </div>
            )
          }

          const m = item
          const mp = getProfile(m.user_id)
          const isOwn = m.user_id === userId
          const isPinned = m.pinned && (() => {
            if (m.pin_started_at && m.pin_duration_hours) {
              return Date.now() < new Date(m.pin_started_at).getTime() + m.pin_duration_hours * 3600000
            }
            return true
          })()

          return (
            <div key={m.id} className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'} mb-2`}>
              {/* Name + time */}
              <div className="flex items-center gap-2 mb-0.5 px-1">
                <span className="text-xs font-medium" style={{ color: mp.color }}>{mp.petIcon} {mp.name}</span>
                <span className="text-xs text-gray-300">
                  {m.created_at ? format(new Date(m.created_at), 'HH:mm') : ''}
                </span>
                {isPinned && <span className="text-xs">📌</span>}
              </div>

              {/* Bubble */}
              <div className="max-w-[85%] rounded-2xl px-3.5 py-2.5 relative group"
                style={{
                  background: isOwn ? mp.color + '18' : 'white',
                  border: `1px solid ${isOwn ? mp.color + '30' : '#E8E0D5'}`,
                  borderRadius: isOwn ? '18px 18px 4px 18px' : '18px 18px 18px 4px',
                }}>
                <p className="text-sm text-gray-700 whitespace-pre-wrap">{m.texte}</p>

                {/* Actions */}
                <div className="flex gap-1 mt-1.5 opacity-0 group-hover:opacity-100 transition"
                  style={{ opacity: pinPicker === m.id ? 1 : undefined }}>
                  {isPinned ? (
                    <button onClick={() => unpinMessage(m)}
                      className="text-xs text-amber-600 px-2 py-0.5 rounded bg-amber-50">Désépingler</button>
                  ) : (
                    <button onClick={() => setPinPicker(pinPicker === m.id ? null : m.id)}
                      className="text-xs text-gray-400 px-2 py-0.5 rounded bg-stone-50">📌</button>
                  )}
                  {isOwn && (
                    <button onClick={() => deleteMessage(m.id)}
                      className="text-xs text-red-400 px-2 py-0.5 rounded bg-red-50">✕</button>
                  )}
                </div>

                {/* Pin duration picker */}
                {pinPicker === m.id && (
                  <div className="mt-2 pt-2 border-t border-stone-100 flex flex-wrap gap-1.5">
                    <span className="text-xs text-gray-400 w-full mb-0.5">Épingler sur le tableau de bord :</span>
                    {PIN_DURATIONS.map(d => (
                      <button key={d.hours} onClick={() => pinMessage(m, d.hours)}
                        className="px-2.5 py-1 text-xs rounded-lg border border-stone-200 bg-white text-gray-600 active:bg-stone-100">
                        {d.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        })}
        <div ref={bottomRef} />
      </div>

      {/* Input bar */}
      <div className="px-4 py-3 bg-white border-t border-stone-100">
        <div className="flex gap-2">
          <input value={input} onChange={e => setInput(e.target.value)}
            placeholder="Écrire un message…"
            className="flex-1 border border-stone-200 rounded-xl px-3 py-2.5 text-sm focus:outline-none focus:border-nid-accent"
            onKeyDown={e => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), sendMessage())} />
          <button onClick={sendMessage}
            className="w-10 h-10 rounded-xl flex items-center justify-center text-white text-lg active:scale-95 transition"
            style={{ background: '#8B5E3C' }}>
            ↑
          </button>
        </div>
      </div>
    </div>
  )
}

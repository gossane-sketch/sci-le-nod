import { useState, useEffect } from 'react'
import { supabase } from '../lib/supabase'
import { PROFILES, MONTHS_FR, DAYS_FR, getProfile } from '../lib/profiles'
import { format, startOfMonth, endOfMonth, eachDayOfInterval, getDay, isSameDay, isToday } from 'date-fns'
import { fr } from 'date-fns/locale'

export default function Calendrier({ userId }) {
  const [calDate, setCalDate] = useState(new Date())
  const [presence, setPresence] = useState([])
  const [selectedDates, setSelectedDates] = useState([])
  const [multiMode, setMultiMode] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    fetchPresence()
    const channel = supabase.channel('presence-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'presence' }, () => fetchPresence())
      .subscribe()
    return () => supabase.removeChannel(channel)
  }, [calDate])

  // Reset selection on month change
  useEffect(() => { setSelectedDates([]); setMultiMode(false) }, [calDate])

  async function fetchPresence() {
    const start = format(startOfMonth(calDate), 'yyyy-MM-dd')
    const end = format(endOfMonth(calDate), 'yyyy-MM-dd')
    const { data } = await supabase.from('presence').select('*').gte('date', start).lte('date', end)
    if (data) setPresence(data)
  }

  function handleDayClick(day) {
    if (multiMode) {
      setSelectedDates(prev => {
        const exists = prev.find(d => isSameDay(d, day))
        return exists ? prev.filter(d => !isSameDay(d, day)) : [...prev, day]
      })
    } else {
      const isAlready = selectedDates.length === 1 && isSameDay(selectedDates[0], day)
      setSelectedDates(isAlready ? [] : [day])
    }
  }

  async function toggleField(dates, profId, field) {
    setSaving(true)
    for (const date of dates) {
      const dateStr = format(date, 'yyyy-MM-dd')
      const existing = presence.find(p => p.date === dateStr && p.user_id === profId)
      const current = existing ? existing[field] : false
      await supabase.from('presence').upsert({
        ...(existing ? { id: existing.id } : {}),
        user_id: profId, date: dateStr,
        present: existing?.present ?? false,
        animaux: existing?.animaux ?? false,
        invites: existing?.invites ?? false,
        [field]: !current,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id,date' })
    }
    setSaving(false)
  }

  async function bulkSetPresence(profId, field, value) {
    setSaving(true)
    for (const date of selectedDates) {
      const dateStr = format(date, 'yyyy-MM-dd')
      const existing = presence.find(p => p.date === dateStr && p.user_id === profId)
      await supabase.from('presence').upsert({
        ...(existing ? { id: existing.id } : {}),
        user_id: profId, date: dateStr,
        present: existing?.present ?? false,
        animaux: existing?.animaux ?? false,
        invites: existing?.invites ?? false,
        [field]: value,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id,date' })
    }
    setSaving(false)
  }

  const days = eachDayOfInterval({ start: startOfMonth(calDate), end: endOfMonth(calDate) })
  const firstDow = (getDay(days[0]) + 6) % 7

  function getPresenceForDate(date) {
    const dateStr = format(date, 'yyyy-MM-dd')
    return presence.filter(p => p.date === dateStr)
  }

  function getPresenceForDateUser(date, profId) {
    const dateStr = format(date, 'yyyy-MM-dd')
    return presence.find(p => p.date === dateStr && p.user_id === profId)
  }

  const presentsThisMonth = PROFILES.map(p => ({
    profile: p,
    count: days.filter(d => getPresenceForDateUser(d, p.id)?.present).length
  }))

  const isSelected = (day) => selectedDates.some(d => isSameDay(d, day))
  const singleSelected = !multiMode && selectedDates.length === 1 ? selectedDates[0] : null

  return (
    <div className="p-4 page-enter">
      {/* Month nav */}
      <div className="flex items-center justify-between mb-3">
        <button onClick={() => setCalDate(d => new Date(d.getFullYear(), d.getMonth() - 1, 1))}
          className="w-10 h-10 flex items-center justify-center rounded-full bg-white border border-stone-200 text-lg text-gray-500 active:bg-stone-100">‹</button>
        <h2 className="text-base font-semibold text-gray-800">
          {MONTHS_FR[calDate.getMonth()]} {calDate.getFullYear()}
        </h2>
        <button onClick={() => setCalDate(d => new Date(d.getFullYear(), d.getMonth() + 1, 1))}
          className="w-10 h-10 flex items-center justify-center rounded-full bg-white border border-stone-200 text-lg text-gray-500 active:bg-stone-100">›</button>
      </div>

      {/* Multi-select toggle */}
      <div className="flex items-center justify-between mb-3">
        <button
          onClick={() => { setMultiMode(!multiMode); setSelectedDates([]) }}
          className="flex items-center gap-2 text-sm px-3 py-1.5 rounded-xl border transition"
          style={multiMode
            ? { background: '#8B5E3C', color: 'white', borderColor: '#8B5E3C' }
            : { background: 'white', color: '#6B7280', borderColor: '#E5E7EB' }}>
          <span>{multiMode ? '✓' : '☐'}</span>
          Sélection multiple
        </button>
        {multiMode && selectedDates.length > 0 && (
          <span className="text-xs px-2 py-1 rounded-full bg-nid-warm text-white font-medium">
            {selectedDates.length} jour{selectedDates.length > 1 ? 's' : ''}
          </span>
        )}
      </div>

      {/* Day labels */}
      <div className="grid grid-cols-7 mb-1">
        {DAYS_FR.map(d => <div key={d} className="text-center text-xs text-gray-400 py-1">{d}</div>)}
      </div>

      {/* Calendar grid */}
      <div className="grid grid-cols-7 gap-px mb-4">
        {Array.from({ length: firstDow }).map((_, i) => <div key={'e' + i} />)}
        {days.map(day => {
          const dayPresence = getPresenceForDate(day)
          const presentProfiles = PROFILES.filter(p => dayPresence.find(r => r.user_id === p.id && r.present))
          const sel = isSelected(day)
          const today = isToday(day)

          return (
            <button key={day.toISOString()} onClick={() => handleDayClick(day)}
              className="aspect-square flex flex-col items-center justify-center rounded-xl transition-all relative"
              style={{
                background: sel ? '#8B5E3C' : today ? '#F5EDD8' : 'white',
                border: sel ? '2px solid #8B5E3C' : today ? '1.5px solid #C4873B' : '1px solid #E8E0D5',
              }}>
              <span className="text-xs font-medium" style={{ color: sel ? 'white' : '#374151' }}>
                {day.getDate()}
              </span>
              {presentProfiles.length > 0 && (
                <div className="flex gap-0.5 mt-0.5 flex-wrap justify-center max-w-5">
                  {presentProfiles.map(p => (
                    <div key={p.id} className="w-1.5 h-1.5 rounded-full" style={{ background: sel ? 'rgba(255,255,255,0.8)' : p.color }} />
                  ))}
                </div>
              )}
            </button>
          )
        })}
      </div>

      {/* Day detail panel */}
      {selectedDates.length > 0 && (
        <div className="bg-white rounded-2xl border border-stone-100 p-4 mb-4">
          <div className="text-sm font-semibold text-gray-700 mb-3">
            {multiMode
              ? `${selectedDates.length} jour${selectedDates.length > 1 ? 's' : ''} sélectionné${selectedDates.length > 1 ? 's' : ''}`
              : format(selectedDates[0], 'EEEE d MMMM', { locale: fr })
            }
            {saving && <span className="ml-2 text-xs text-gray-400">Enregistrement…</span>}
          </div>

          {multiMode && (
            <div className="text-xs text-gray-400 mb-3 flex flex-wrap gap-1">
              {selectedDates.sort((a,b) => a-b).map(d => (
                <span key={d.toISOString()} className="px-1.5 py-0.5 bg-stone-100 rounded">
                  {format(d, 'd')}
                </span>
              ))}
            </div>
          )}

          {PROFILES.map(p => {
            // For multi-mode: show current state of first selected date
            const refDate = selectedDates[0]
            const rec = getPresenceForDateUser(refDate, p.id)
            return (
              <div key={p.id} className="flex items-center justify-between py-2.5 border-t border-stone-50">
                <div className="flex items-center gap-2">
                  <div className="w-7 h-7 rounded-full flex items-center justify-center text-sm"
                    style={{ background: p.bg }}>{p.petIcon}</div>
                  <span className="text-sm font-medium text-gray-700">{p.name}</span>
                </div>
                <div className="flex items-center gap-3">
                  {[
                    { field: 'present', label: 'Présent·e' },
                    { field: 'animaux', label: p.petIcon },
                    { field: 'invites', label: '👥' },
                  ].map(({ field, label }) => (
                    <div key={field} className="flex flex-col items-center gap-0.5">
                      <button
                        onClick={() => {
                          if (multiMode) {
                            bulkSetPresence(p.id, field, !rec?.[field])
                          } else {
                            toggleField(selectedDates, p.id, field)
                          }
                        }}
                        className={`toggle-switch ${rec?.[field] ? 'on' : ''}`} />
                      <span className="text-xs text-gray-400">{label}</span>
                    </div>
                  ))}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Vue globale */}
      <div className="bg-white rounded-2xl border border-stone-100 p-4">
        <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-3">Présences ce mois</div>
        {presentsThisMonth.map(({ profile: p, count }) => (
          <div key={p.id} className="flex items-center gap-3 mb-2">
            <div className="w-20 text-sm text-gray-600 flex items-center gap-1.5">
              <span>{p.petIcon}</span><span>{p.short}</span>
            </div>
            <div className="flex-1 h-5 bg-stone-50 rounded-full overflow-hidden">
              <div className="h-full rounded-full flex items-center justify-end pr-2 transition-all duration-500"
                style={{ width: `${Math.round(count / days.length * 100)}%`, background: p.color, minWidth: count > 0 ? '2rem' : 0 }}>
                {count > 0 && <span className="text-white text-xs">{count}j</span>}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

'use client'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ActionButton, api } from '@/components/PlatformUI'
import { PageHeader } from '@/components/OmniPage'

type Row = { key: string; name: string; owner?: string; due?: string; reason: string }
export default function ShiftHandover() {
  const [hours, setHours] = useState(8)
  const [mine, setMine] = useState(false)
  const [page, setPage] = useState(1)
  const [data, setData] = useState<{data: Row[]; total: number}>()
  const [error, setError] = useState('')
  useEffect(() => {
    let valid = true
    let latest = 0
    async function load() {
      const id = ++latest
      try {
        const value = await api<{data: Row[]; total: number}>(`/api/operations/handover?hours=${hours}&mine=${mine}&page=${page}`)
        if (valid && latest === id) { setData(value); setError('') }
      } catch(e) { if(valid && id === latest) setError(e instanceof Error ? e.message : 'Could not load handover') }
    }
    setData(undefined); void load()
    const timer = window.setInterval(load,60000)
    window.addEventListener('inbox:refresh',load)
    return () => {valid=false; clearInterval(timer); window.removeEventListener('inbox:refresh',load)}
  },[hours,mine,page])
  return <div className="space-y-4"><PageHeader title="Shift handover" description="Overdue callbacks, unowned failed transfers and open follow-ups from the outgoing shift." />
    <section className="surface-panel rounded-2xl p-5"><div className="flex flex-wrap items-center gap-4"><label>Shift window <select value={hours} onChange={e=>{setHours(+e.target.value);setPage(1)}}>{[4,8,12,24].map(h=><option key={h} value={h}>Last {h} hours</option>)}</select></label>
      <label><input type="checkbox" checked={mine} onChange={e=>{setMine(e.target.checked);setPage(1)}} /> Assigned to me</label></div>
      {error && <p role="alert">{error}</p>}{!data ? <p role="status">Loading handover…</p> : <>
        {data.data.map(row=><Link className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t py-3" key={row.key} href={`/inbox?open=${encodeURIComponent(row.key)}`}><span><strong>{row.name}</strong> · {row.reason}</span><span className="text-sm">{row.owner || 'Unassigned'}{row.due ? ' · '+new Date(row.due).toLocaleString() : ''}</span></Link>)}
        {!data.total && <p className="mt-4 text-slate-600">Nothing waiting for handover.</p>}
        <div className="mt-3 flex gap-2">{page>1 && <ActionButton onClick={()=>setPage(page-1)}>Previous</ActionButton>}{page*30<data.total && <ActionButton onClick={()=>setPage(page+1)}>Next</ActionButton>}</div></>}
    </section></div>
}

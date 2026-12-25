'use client'
import { useEffect, useState } from 'react'
import { ActionButton, api } from '@/components/PlatformUI'
import { PageHeader } from '@/components/OmniPage'
type Run = { at: string; answer: string; ok: boolean; problems: string[]; model: string; first_text_ms: number }
type Case = { _id:string; question:string; expected:string; category:string; runs:Run[] }
const path='/api/operations/voice-tests'
export default function VoiceRegression() {
  const [cases,setCases]=useState<Case[]>([])
  const [question,setQuestion]=useState('')
  const [expected,setExpected]=useState('')
  const [category,setCategory]=useState('Product')
  const [busy,setBusy]=useState('')
  const [error,setError]=useState('')
  const load=async()=>setCases((await api<{data:Case[]}>(path)).data)
  useEffect(()=>{void load().catch(e=>setError(e.message))},[])
  async function run(ids: string[]) {
    setError('')
    for (const id of ids) {
      setBusy(id)
      try { await api(path+'/'+id+'/run',{method:'POST'}); await load() }
      catch(e) {setError(e instanceof Error?e.message:'Test failed'); break}
    }
    setBusy('')
  }
  return <div className="space-y-4"><PageHeader title="Voice regression tests" description="Replay a saved question through the voice prompt and model. Check the expected phrase, unsupported numbers and time to first answer text."/>
    <form className="surface-panel space-y-3 rounded-2xl p-5" onSubmit={async e=>{
      e.preventDefault(); setBusy('add'); setError('')
      try {await api(path,{method:'POST',body:JSON.stringify({category,question,expected})});setQuestion('');setExpected('');await load()}
      catch(e){setError(e instanceof Error?e.message:'Could not save test')}finally{setBusy('')}
    }}><h2 className="font-semibold">Add a test question</h2><label className="block">Category <select value={category} onChange={e=>setCategory(e.target.value)}>{['Product','Delivery','Callback','Transfer','Other'].map(c=><option key={c}>{c}</option>)}</select></label>
      <label className="block">Caller question<input className="mt-1 block w-full" required maxLength={600} value={question} onChange={e=>setQuestion(e.target.value)}/></label>
      <label className="block">Expected phrase<input className="mt-1 block w-full" required maxLength={200} value={expected} onChange={e=>setExpected(e.target.value)}/></label>
      <ActionButton type="submit" disabled={!!busy}>Save test</ActionButton></form>
    {error && <p role="alert">{error}</p>}<section className="surface-panel rounded-2xl p-5"><div className="flex items-center justify-between"><h2 className="font-semibold">Saved tests</h2><ActionButton disabled={!!busy||!cases.length} onClick={()=>run(cases.map(c=>c._id))}>Run all</ActionButton></div>
      {cases.map(c=><article key={c._id} className="mt-3 border-t py-3"><div className="flex flex-wrap items-center justify-between gap-2"><strong>{c.question}</strong><ActionButton disabled={!!busy} onClick={()=>run([c._id])}>{busy===c._id?'Testing…':'Run test'}</ActionButton></div>
        <p className="text-sm text-slate-600">{c.category} · Expected phrase: {c.expected}</p>
        {c.runs.map((r,i)=><details className="mt-2" key={r.at} open={i===0}><summary>{r.ok?'Passed':'Review'} · {r.first_text_ms} ms to first text · {new Date(r.at).toLocaleString()}</summary><p className="mt-1">{r.answer}</p><p className="text-sm">{r.problems.join(' · ')}</p></details>)}</article>)}
      {!cases.length && <p className="mt-4 text-sm text-slate-600">Save a representative caller question to start comparing replies.</p>}</section></div>
}

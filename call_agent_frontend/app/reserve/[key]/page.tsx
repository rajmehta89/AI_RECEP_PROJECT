'use client'
import { useEffect, useState } from 'react'
import BrandMark from '@/components/BrandMark'
import { Booking, Service, SlotForm, RecordView, base } from '@/components/BookingFlow'
import { api, userFacingError } from '@/components/PlatformUI'
import { BookingChat } from '@/components/BookingChat'

export default function Reserve({ params }: { params: { key: string } }) {
  const [service, setService] = useState<Service>()
  const [booking, setBooking] = useState<Booking>()
  const [token, setToken] = useState('')
  const [error, setError] = useState('')
  const [chat, setChat] = useState(false)
  const [review, setReview] = useState<{ summary: string; expires: string; secret: string }>()
  const [saving, setSaving] = useState(false)
  const [issue, setIssue] = useState('')
  const reviewPath = base + '/public/' + encodeURIComponent(params.key) + '/review'
  useEffect(() => {
    let active = true
    const [id, secret] = location.hash.slice(1).split('.')
    async function load() {
      if (id.startsWith('review=')) {
        const key = id.slice(7)
        const proposal = await api<{ service: Service; summary: string; expires: string }>(reviewPath, {
          headers: { 'X-Booking-Token': key },
        })
        if (active) {
          setService(proposal.service)
          setReview({ ...proposal, secret: key })
        }
      } else if (id) {
        const result = await api<{ booking: Booking; service: Service }>(
          base + '/manage/' + encodeURIComponent(id),
          { headers: { 'X-Booking-Token': secret || '' } },
        )
        if (result.booking.service !== params.key) throw new Error('Invalid booking link')
        if (active) {
          setBooking(result.booking)
          setToken(secret)
          setService(result.service)
        }
      } else {
        const s = await api<Service>(base + '/public/' + params.key)
        if (active) setService(s)
      }
    }
    load().catch((e) => {
      if (active) setError(userFacingError(e))
    })
    return () => {
      active = false
    }
  }, [params.key, reviewPath])
  async function confirmReview() {
    if (saving || !review) return
    setSaving(true)
    setIssue('')
    try {
      update(await api<Booking>(reviewPath, { method: 'POST', headers: { 'X-Booking-Token': review.secret } }))
      setReview(undefined)
    } catch (e) {
      setIssue(userFacingError(e))
    } finally {
      setSaving(false)
    }
  }
  function update(b: Booking) {
    if (b.manage) {
      const hash = new URL(b.manage).hash
      history.replaceState(null, '', hash)
      setToken(hash.slice(1).split('.')[1])
    }
    setBooking(b)
    window.scrollTo(0, 0)
  }
  return (
    <main className="bk bk-public">
      <section className="bk-panel bk-stack">
        <div className="bk-brand">
          <BrandMark size={28} />
          {service?.brand || 'Bookings'}
        </div>
        {error ? (
          <>
            <p className="bk-error" role="alert">
              {error}
            </p>
            {location.hash && (
              <a href={location.pathname} className="bk-link">
                Start a new booking
              </a>
            )}
          </>
        ) : !service ? (
          <p role="status">Loading booking details…</p>
        ) : booking ? (
          <RecordView booking={booking} service={service} token={token} onUpdate={update} />
        ) : review ? (
          <>
            <h1>Review your booking</h1>
            <div className="bk-highlight">
              <h2>{service.name}</h2>
              <p>{review.summary}</p>
            </div>
            <p>
              {service.duration} min · {service.timezone}
            </p>
            {service.policy && <p>{service.policy}</p>}
            <small>
              We’ll check the time again when you confirm. This link expires at{' '}
              {new Date(review.expires.endsWith('Z') ? review.expires : review.expires + 'Z').toLocaleTimeString(
                [],
                { hour: 'numeric', minute: '2-digit' },
              )}{' '}
              on your device.
            </small>
            {issue && (
              <p className="bk-error" role="alert">
                {issue}
              </p>
            )}
            <button className="bk-btn primary" disabled={saving} onClick={confirmReview}>
              {saving ? 'Checking availability…' : service.approval ? 'Submit for approval' : 'Confirm booking'}
            </button>
            <a className="bk-link" href={'/reserve/' + service._id}>
              Choose another time
            </a>
          </>
        ) : (
          <>
            <h1>{service.name}</h1>
            {service.chat && (
              <div className="bk-tabs">
                <button aria-pressed={!chat} onClick={() => setChat(false)}>
                  Choose a time
                </button>
                <button aria-pressed={chat} onClick={() => setChat(true)}>
                  Chat to book
                </button>
              </div>
            )}
            {chat && service.chat ? (
              <>
                <small>
                  {service.duration} min · {service.timezone}
                </small>
                <BookingChat service={service._id} zone={service.timezone} onBook={update} />
              </>
            ) : (
              <SlotForm service={service} onSave={update} />
            )}
          </>
        )}
      </section>
    </main>
  )
}

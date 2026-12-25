'use client'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, Settings2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { PageHeader } from '@/components/OmniPage'
import { useWorkspaceUser } from '@/components/WorkspaceUser'
import { BookingSettings } from '@/components/BookingSettings'
import { Connections } from '@/components/BookingConnections'
import { Service, base } from '@/components/BookingFlow'
import { api, userFacingError } from '@/components/PlatformUI'
import '@/components/bookings.css'

type Config = {
  settings?: Service
  email: string
  brand: string
  origin: string
  sending: boolean
  local_mail: boolean
  meet: boolean
  providers: Record<string, boolean>
}
export default function BookingConfiguration() {
  const { can } = useWorkspaceUser()
  const [data, setData] = useState<Config>()
  const [error, setError] = useState('')
  const [panel, setPanel] = useState('Connections')
  useEffect(() => {
    api<Config>(base + '/configuration')
      .then(setData)
      .catch((e) => setError(userFacingError(e)))
  }, [])
  return (
    <div className="bk">
      <PageHeader
        icon={Settings2}
        title="Booking configuration"
        description="Connect your calendar, manage messaging and set defaults for new services."
        actions={
          <Link className="bk-btn action-button action-button-neutral" href="/bookings">
            <ArrowLeft size={15} />
            Bookings
          </Link>
        }
      />
      <div className="bk-tabs">
        {['Connections', 'Service defaults'].map((tab) => (
          <button key={tab} aria-pressed={panel === tab} onClick={() => setPanel(tab)}>
            {tab}
          </button>
        ))}
        <Link href="/bookings/channels" className="bk-link self-center">
          Booking channels
        </Link>
        {can('manage_automations') && (
          <Link href="/automations" className="bk-link self-center">
            Automations
          </Link>
        )}
      </div>
      {error ? (
        <p className="bk-error" role="alert">
          {error}
        </p>
      ) : !data ? (
        <p>Loading configuration…</p>
      ) : panel === 'Connections' ? (
        <Connections
          mail={data.providers.Email}
          onConnected={(connection) =>
            setData(
              (prev) =>
                prev && {
                  ...prev,
                  meet: !!connection.calendar && connection.meet !== false,
                  providers: {
                    ...prev.providers,
                    'Google Calendar and Meet': !!connection.calendar,
                    'Twilio SMS': !!connection.sms,
                    WhatsApp: !!connection.whatsapp,
                    Email: !!connection.sender || connection.server_mail,
                  },
                },
            )
          }
        />
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(280px,1fr)]">
          <section className="surface-panel bk-stack p-5">
            <h2>Service defaults</h2>
            <BookingSettings
              configure
              service={data.settings}
              email={data.email}
              brand={data.brand}
              meet={data.meet}
              google={data.providers['Google Calendar and Meet']}
              onSave={(settings) => {
                setData({ ...data, settings })
                toast.success('Booking configuration saved')
              }}
            />
          </section>
          <aside className="surface-panel bk-stack p-5 xl:sticky xl:top-24">
            <h2>Connections</h2>
            {Object.entries(data.providers).map(([name, enabled]) => (
              <div className="bk-row bk-between" key={name}>
                <b>{name}</b>
                <span className={'bk-status ' + (enabled ? 'confirmed' : 'cancelled')}>
                  {enabled ? 'Configured' : 'Not configured'}
                </span>
              </div>
            ))}
            <small>Manage calendar and messaging accounts in Connections.</small>
            <h3>Notifications</h3>
            <p>
              {data.local_mail ? (
                <>
                  Open the{' '}
                  <a href="http://localhost:8026" className="bk-link" target="_blank" rel="noreferrer">
                    local test inbox ↗
                  </a>{' '}
                  to see both copies of a booking email.
                </>
              ) : data.sending ? (
                'Sending enabled for configured channels.'
              ) : (
                'Preview only. Open a booking to review the customer and host messages.'
              )}
            </p>
            <h3>Booking link origin</h3>
            <p>{data.origin}</p>
            {/localhost|127\.0\.0\.1/.test(data.origin) && (
              <p>
                These links work on this computer. Set a public HTTPS address before sharing them with customers.
              </p>
            )}
            <h3>Meeting links</h3>
            <p>
              Online services can generate a unique Jitsi room, use an existing video link, or request Google Meet
              when connected.
            </p>
          </aside>
        </div>
      )}
    </div>
  )
}

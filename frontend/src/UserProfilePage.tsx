import { Button } from './ui/Button'
import { lazy, Suspense, useId, useState } from 'react'
import type { ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowUpRight, Building2, CarFront, ContactRound, Gauge, Mail, Pencil, Phone, ShieldCheck, UserRound } from 'lucide-react'
import type { Session, Tenant } from './api'
import { peopleApi } from './peopleApi'
import { ProtectedImage } from './ProtectedImage'
import { initials } from './peopleDisplay'
import { UserProfileEditor } from './UserProfileEditor'
import { GroupAssignmentDialog } from './PermissionGroups'
import { QueryMessage } from './FleetFields'
import { ProfileCompanyAccess } from './ProfileCompanyAccess'
import { TabButton } from './ui/TabButton'
import { EntraConnection } from './EntraConnection'
import { mileageApi } from './mileageApi'
import { ProfileMileageSummary } from './ProfileMileageSummary'
import { ProfileEditDrawer } from './ProfileEditDrawer'
import './profiles.css'

const ProfileMileageLedger = lazy(() => import('./MileagePanel').then(module => ({ default: module.MileageLedgerPanel })))

export function UserProfilePage({ id, actor, tenant, onBack, onVehicle }: {
  id: string; actor: Session; tenant?: Tenant; onBack: () => void; onVehicle?: (id: string) => void
}) {
  const client = useQueryClient()
  const [groups, setGroups] = useState(false)
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)
  const profile = useQuery({ queryKey: ['person-profile', actor.id, tenant?.id, id, actor.systemPermissions?.join(','), tenant?.permissions.join(',')], queryFn: ({ signal }) => peopleApi.profile(id, tenant?.id, signal), retry: false })
  async function refresh() {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['person-profile'] }), client.invalidateQueries({ queryKey: ['user-profile'] }),
      client.invalidateQueries({ queryKey: ['people-list'] }), client.invalidateQueries({ queryKey: ['members'] }),
      client.invalidateQueries({ queryKey: ['system-users'] }), client.invalidateQueries({ queryKey: ['session'] }),
      client.invalidateQueries({ queryKey: ['profile-member'] }), client.invalidateQueries({ queryKey: ['tenants'] }),
    ])
  }
  const person = profile.isError ? undefined : profile.data?.person
  const systemManager = actor.systemPermissions?.includes('system.manage') ?? false
  const canManageAccount = systemManager && !!person && !!profile.data?.canManageAccount
  const ownProfile = id === actor.id
  const canEdit = !!person && !!profile.data?.canEdit && (ownProfile || canManageAccount)
  const canReadMileage = !!person && !!tenant && (tenant.permissions.includes('mileage.manage') || ownProfile && tenant.permissions.includes('mileage.record'))
  const mileage = useQuery({
    queryKey: ['mileage', tenant?.id, id, 'current', actor.id],
    queryFn: ({ signal }) => mileageApi.current(tenant!.id, id, signal),
    enabled: canReadMileage, retry: false,
  })
  const canManageGroups = systemManager || !!tenant?.permissions.includes('permissions.manage')
  const canManageAccess = canManageGroups || !!(tenant?.permissions.includes('members.update') && tenant.permissions.includes('members.read'))
  function edit() { setSaved(false); setEditing(true) }
  return <section className="profile-page" aria-label="Felhasználói profil">
    <Button className="text-button org-back profile-back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true" />Vissza a felhasználókhoz</Button>
    <QueryMessage pending={profile.isPending} error={profile.error} retry={() => void profile.refetch()} />
    {profile.data && person && <section className="profile-summary" aria-label="Profil fejléc">
      <div className={`profile-cover${person.cardBackgroundRevision ? ' profile-cover-with-image' : ''}`}>
        {person.cardBackgroundRevision && <ProtectedImage path={peopleApi.cardBackgroundPath(id)} tenantId={tenant?.id}
          revision={person.cardBackgroundRevision} alt="" className="profile-summary-background" fallback={null} />}
        <span className="profile-cover-label">{ownProfile ? 'Saját profil' : 'Munkatársprofil'}</span>
      </div>
      <div className="profile-heading">
        <ProtectedImage path={peopleApi.avatarPath(id)} tenantId={tenant?.id} revision={person.avatarRevision}
          alt={`${person.displayName} profilképe`} fallback={initials(person.displayName)} className="profile-portrait" />
        <div className="profile-identity"><h2>{person.displayName}</h2><div className="profile-meta"><span>@{person.id}</span>
          {ownProfile && systemManager && <span className="profile-role"><ShieldCheck size={14} aria-hidden="true" />Rendszerkezelő</span>}
          {tenant && <span className="profile-company-context" aria-label="Aktuális céges nézet"><Building2 size={14} aria-hidden="true" />{tenant.name}</span>}
        </div></div>
        {canEdit && <Button type="button" className="primary-button profile-edit-action" aria-haspopup="dialog" onClick={edit}><Pencil size={16} aria-hidden="true" />Profil szerkesztése</Button>}
      </div>
    </section>}
    {saved && <p className="notice profile-saved" role="status">A profiladatok elmentve és naplózva.</p>}
    {(person || canManageAccess) && <ProfileSections sections={[
      { id: 'data', label: 'Áttekintés', icon: <UserRound size={16} aria-hidden="true" />, content: (active, openTab) => profile.data && person && <div className="profile-overview">
        <section className="profile-card profile-contact-card" aria-label="Kapcsolattartási adatok">
          <div className="profile-card-heading"><h3>Kapcsolat</h3><ContactRound size={18} aria-hidden="true" /></div>
          <dl className="profile-contact">
            <div><dt><span className="profile-field-icon"><Mail size={18} aria-hidden="true" /></span>E-mail-cím</dt><dd><a href={`mailto:${person.email}`}>{person.email}</a></dd></div>
            <div><dt><span className="profile-field-icon"><Phone size={18} aria-hidden="true" /></span>Telefonszám</dt><dd>{person.phoneNumber ? <a href={`tel:${person.phoneNumber}`}>{person.phoneNumber}</a> : canEdit ? <Button type="button" variant="link" className="profile-add-phone" onClick={edit}>Telefonszám hozzáadása</Button> : 'Nincs megadva'}</dd></div>
            <div className="profile-username"><dt><span className="profile-field-icon"><UserRound size={18} aria-hidden="true" /></span>Felhasználónév</dt><dd>{person.id}</dd></div>
          </dl>
        </section>
        <div className="profile-sidepanels">
          <section className="profile-card" aria-label="Céges kapcsolatok">
            <div className="profile-card-heading"><h3>Céges hozzáférések</h3><Building2 size={18} aria-hidden="true" /></div>
            {tenant && canManageAccess ? active && <ProfileCompanyAccess user={actor} tenant={tenant} id={id} onChanged={refresh} compact /> :
              <ProfileEmpty icon={<Building2 size={20} aria-hidden="true" />} title={tenant?.name ?? 'Nincs kiválasztott cég'}>
                {tenant ? 'Az adatlap az aktuális céges nézetben elérhető adatokat mutatja.' : 'A céges hozzárendelések megtekintéséhez válassz céges nézetet.'}
              </ProfileEmpty>}
            {canManageAccess && <Button type="button" variant="outline" className="profile-access-link" onClick={() => openTab('access')}>Hozzáférések kezelése<ArrowUpRight size={16} aria-hidden="true" /></Button>}
          </section>
          {canReadMileage && <section className="profile-card profile-month" aria-label="Aktuális havi km-állás"><h3>Aktuális havi km-állás</h3>
            <QueryMessage pending={mileage.isPending} error={mileage.error} retry={() => void mileage.refetch()} />
            {mileage.data && !mileage.isError && <ProfileMileageSummary report={mileage.data} onOpen={() => openTab('mileage')} />}
          </section>}
          <section className="profile-card" aria-label="Aktuális járművek"><div className="profile-card-heading"><h3>Aktuális járművek</h3><CarFront size={18} aria-hidden="true" /></div>
            {tenant && profile.data.vehicles.length ? <ul className="profile-vehicles">{profile.data.vehicles.map(car => <li key={car.id}>
              <CarFront size={20} aria-hidden="true" /><div><strong>{car.registration}</strong><p>{car.make} {car.model}</p>{car.siteName && <small>{car.siteName}</small>}</div>
              {onVehicle && <Button type="button" variant="ghost" aria-label={`Jármű megnyitása: ${car.registration}`} onClick={() => onVehicle(car.id)}><ArrowUpRight size={18} aria-hidden="true" /></Button>}
            </li>)}</ul> : <ProfileEmpty icon={<CarFront size={20} aria-hidden="true" />} title={tenant ? 'Nincs megtekinthető jármű.' : 'Nincs kiválasztott cég'}>
              {tenant ? 'Itt jelennek meg a számodra megtekinthető, aktuálisan hozzárendelt járművek.' : 'Cég kiválasztása után láthatók az elérhető jármű-hozzárendelések.'}
            </ProfileEmpty>}
          </section>
        </div>
      </div> },
      ...(canReadMileage && tenant ? [{ id: 'mileage', label: 'Havi km-elszámolás', icon: <Gauge size={16} aria-hidden="true" />,
        content: (_: boolean, _openTab: (id: string) => void, opened: boolean) => opened && <section className="profile-card profile-ledger">
          <h3>Havi km-elszámolás</h3>
          <QueryMessage pending={mileage.isPending} error={mileage.error} retry={() => void mileage.refetch()} />
          {mileage.data && !mileage.isError && <Suspense fallback={<p className="notice" role="status">Elszámolás betöltése…</p>}>
            <ProfileMileageLedger tenant={tenant} user={actor} subjectId={id} initialMonth={mileage.data.month} latestMonth={mileage.data.month} />
          </Suspense>}
        </section> }] : []),
      ...(canManageAccess ? [{ id: 'access', label: 'Céges hozzáférések', icon: <Building2 size={16} aria-hidden="true" />, content: (active: boolean) => <section className="profile-card" aria-label="Céges hozzáférések kezelése">
        <div className="profile-access-heading"><h3>Céges hozzáférések</h3>
          {canManageGroups && <Button className="secondary-button" onClick={() => setGroups(true)}>Céges hozzáférések és csoportok</Button>}
        </div>
        {active && (tenant ? <ProfileCompanyAccess key={tenant.id} user={actor} tenant={tenant} id={id} onChanged={refresh} /> : <ProfileEmpty icon={<Building2 size={20} aria-hidden="true" />} title="Nincs kiválasztott cég">Válassz céges nézetet a hozzáférések megtekintéséhez.</ProfileEmpty>)}
      </section> }] : []),
      ...(canManageAccount || ownProfile ? [{ id: 'security', label: 'Fiókbiztonság', icon: <ShieldCheck size={16} aria-hidden="true" />, content: (active: boolean) => <section className="profile-card">
        {canManageAccount && <UserProfileEditor id={id} actor={actor} section="security" active={active} />}
        {ownProfile && active && <EntraConnection userId={id} />}
      </section> }] : []),
    ]} />}
    {editing && canEdit && profile.data && <ProfileEditDrawer profile={profile.data} actor={actor} tenant={tenant} canManageAccount={canManageAccount}
      onChanged={refresh} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); setSaved(true) }} />}
    {groups && <GroupAssignmentDialog user={actor} userId={id} onClose={() => { setGroups(false); void refresh() }} />}
  </section>
}

function ProfileEmpty({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <div className="profile-empty"><span className="profile-field-icon">{icon}</span><div><h4>{title}</h4><p>{children}</p></div></div>
}

type ProfileSection = { id: string; label: string; icon: ReactNode; content: (active: boolean, openTab: (id: string) => void, opened: boolean) => ReactNode }

function ProfileSections({ sections }: { sections: ProfileSection[] }) {
  const uid = useId()
  const [selection, setSelection] = useState({ id: 'data', opened: ['data'] })
  const active = sections.some(section => section.id === selection.id) ? selection.id : sections[0].id
  const openTab = (id: string, focus = true) => {
    setSelection(previous => ({ id, opened: previous.opened.includes(id) ? previous.opened : [...previous.opened, id] }))
    if (focus) document.getElementById(`${uid}-${id}-tab`)?.focus()
  }
  return <section className="profile-tabbed-panel">
    <div className="profile-tabs" role="tablist" aria-label="Felhasználói adatlap részei" onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
      event.preventDefault()
      const index = sections.findIndex(section => section.id === active)
      const next = event.key === 'Home' ? sections[0] : event.key === 'End' ? sections[sections.length - 1]
        : sections[(index + (event.key === 'ArrowRight' ? 1 : sections.length - 1)) % sections.length]
      openTab(next.id)
    }}>
      {sections.map(section => <TabButton key={section.id} role="tab" id={`${uid}-${section.id}-tab`}
        aria-selected={active === section.id} aria-controls={`${uid}-${section.id}`} tabIndex={active === section.id ? 0 : -1}
        onClick={() => openTab(section.id, false)}>{section.icon}{section.label}</TabButton>)}
    </div>
    {sections.map(section => <div key={section.id} role="tabpanel" className="profile-tab-panel" id={`${uid}-${section.id}`}
      aria-labelledby={`${uid}-${section.id}-tab`} hidden={active !== section.id} tabIndex={0}>{section.content(active === section.id, openTab, selection.opened.includes(section.id))}</div>)}
  </section>
}

import { useIsMutating, useMutation } from '@tanstack/react-query'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { AccessDialog } from './AccessDialog'
import type { Session, Tenant } from './api'
import { peopleApi } from './peopleApi'
import type { PersonProfile } from './peopleApi'
import { PersonCardCover } from './PersonCardCover'
import { ProtectedImage } from './ProtectedImage'
import { initials } from './peopleDisplay'
import { UserProfileEditor } from './UserProfileEditor'
import { Button } from './ui/Button'

export function ProfileEditDrawer({ profile, actor, tenant, canManageAccount, onChanged, onClose, onSaved }: {
  profile: PersonProfile; actor: Session; tenant?: Tenant; canManageAccount: boolean
  onChanged: () => Promise<void>; onClose: () => void; onSaved: () => void
}) {
  const person = profile.person
  const ownProfile = person.id === actor.id
  const accountPending = useIsMutating({ mutationKey: ['user-profile-edit', actor.id, person.id] }) > 0
  const avatar = useMutation({
    mutationFn: (file: File | null) => file ? peopleApi.avatar(person.id, file, profile.version) : peopleApi.deleteAvatar(person.id, profile.version),
    onSuccess: onChanged,
  })
  const background = useMutation({
    mutationFn: (file: File | null) => file ? peopleApi.saveCardBackground(file, profile.version) : peopleApi.deleteCardBackground(profile.version),
    onSuccess: onChanged,
  })
  const save = useMutation({
    mutationFn: (body: { displayName: string; phoneNumber: string | null }) => peopleApi.editSelf({ ...body, version: profile.version }),
    onSuccess: async () => { await onChanged(); onSaved() },
  })
  const pending = avatar.isPending || background.isPending || save.isPending || accountPending
  return <AccessDialog title="Profil szerkesztése" className="profile-edit-drawer" pending={pending} onClose={onClose}>
    <p className="profile-drawer-intro">Profilkép, borító és kapcsolattartási adatok.</p>
    <section className="profile-avatar-editor" aria-label="Profilkép">
      <ProtectedImage path={peopleApi.avatarPath(person.id)} tenantId={tenant?.id} revision={person.avatarRevision}
        alt={`${person.displayName} profilképe`} fallback={initials(person.displayName)} className="profile-edit-avatar" />
      <div><h3>Profilkép</h3><div className="profile-photo-actions">
        <label className="secondary-button photo-file-button"><Camera size={16} aria-hidden="true" />Profilkép feltöltése
          <input aria-label="Profilkép feltöltése" type="file" accept="image/jpeg,image/png,image/gif" disabled={pending} onChange={event => {
            const file = event.target.files?.[0]; if (file) avatar.mutate(file); event.target.value = ''
          }} />
        </label>
        {person.avatarRevision && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => avatar.mutate(null)}><Trash2 size={15} aria-hidden="true" />Kép eltávolítása</Button>}
      </div><p className="field-hint">JPG, PNG vagy animált GIF · legfeljebb 5 MB</p></div>
    </section>
    {avatar.isPending && <p role="status">Kép mentése…</p>}
    {avatar.error && <p className="form-error" role="alert">{avatar.error.message}</p>}
    {ownProfile && <section className="profile-card-background" aria-label="Portrékártya háttere">
      <h3>Borító és portrékártya</h3>
      <PersonCardCover id={person.id} name={person.displayName} tenantId={tenant?.id} avatar={person.avatarRevision} background={person.cardBackgroundRevision} />
      <div className="profile-photo-actions">
        <label className="secondary-button photo-file-button"><ImagePlus size={16} aria-hidden="true" />{person.cardBackgroundRevision ? 'Háttér cseréje' : 'Háttér feltöltése'}
          <input aria-label="Kártyaháttér feltöltése" type="file" accept="image/jpeg,image/png,image/gif" disabled={pending} onChange={event => {
            const file = event.target.files?.[0]; if (file) background.mutate(file); event.target.value = ''
          }} />
        </label>
        {person.cardBackgroundRevision && <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => background.mutate(null)}><Trash2 size={15} aria-hidden="true" />Háttér eltávolítása</Button>}
      </div>
      <p className="field-hint">JPG, PNG vagy animált GIF · legfeljebb 5 MB</p>
      {background.isPending && <p role="status">Háttér mentése…</p>}
      {background.error && <p className="form-error" role="alert">{background.error.message}</p>}
    </section>}
    <p className="field-hint">A képek feltöltéskor azonnal mentődnek. Az adatmezők külön menthetők.</p>
    <section className="profile-drawer-details" aria-label="Személyes adatok szerkesztése"><h3>Személyes adatok</h3>
      {canManageAccount ? <UserProfileEditor id={person.id} actor={actor} section="profile" disabled={pending} onSaved={onSaved} /> :
        <form className="account-form" key={JSON.stringify([person.displayName, person.phoneNumber])} onSubmit={event => {
          event.preventDefault(); const data = new FormData(event.currentTarget)
          save.mutate({ displayName: String(data.get('name')).trim(), phoneNumber: String(data.get('phone')).trim() || null })
        }}>
          <label>Teljes név<input name="name" defaultValue={person.displayName} required maxLength={120} disabled={pending} data-autofocus /></label>
          <label>Telefonszám<input name="phone" type="tel" defaultValue={person.phoneNumber ?? ''} maxLength={40} disabled={pending} /></label>
          {save.error && <p className="form-error" role="alert">{save.error.message}</p>}
          <div className="dialog-actions"><Button className="primary-button" loading={save.isPending} disabled={pending}>Profil mentése</Button></div>
        </form>}
    </section>
    <Button type="button" variant="ghost" className="profile-drawer-cancel" disabled={pending} onClick={onClose}>Mégse</Button>
  </AccessDialog>
}

import { chooseOption } from './selectTestUtils'
import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from './api'
import { mediaApi, peopleApi } from './peopleApi'
import { VehicleCreatePage } from './VehicleCreatePage'
import { PeopleList } from './PeopleList'
import { UserProfilePage } from './UserProfilePage'

const user = { id: 'anna', displayName: 'Anna', email: 'anna@example.test', systemPermissions: [] }
const tenant = { id: 'company', name: 'Flotta', permissions: ['vehicles.create'] }
const car = { id: 'car', registration: 'NEW-123', make: 'Új gyártó', model: 'Új modell', status: 'Active', version: 1 }
function mount(element: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(<QueryClientProvider client={client}>{element}</QueryClientProvider>)
}
beforeEach(() => {
  vi.restoreAllMocks()
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
  vi.stubGlobal('fetch', vi.fn(async () => new Response('[]')))
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() }))
  vi.spyOn(api, 'vehicleCreationOptions').mockResolvedValue({ canCreateUnassigned: true, sites: [], servicePartners: [] })
})
async function fill() {
  fireEvent.change(await screen.findByLabelText('Rendszám'), { target: { value: car.registration } })
  fireEvent.change(screen.getByLabelText('Gyártó'), { target: { value: car.make } })
  fireEvent.change(screen.getByLabelText('Modell'), { target: { value: car.model } })
  await chooseOption(screen.getByLabelText('Karosszéria'), 'Estate')
}

it('creates with the complete editable fields and no mandatory photograph', async () => {
  const created = vi.spyOn(api, 'createVehicle').mockResolvedValue(car)
  const upload = vi.spyOn(mediaApi, 'upload')
  const done = vi.fn()
  mount(<VehicleCreatePage user={user} tenant={tenant} onBack={vi.fn()} onCreated={done} />)
  await fill()
  expect(screen.getByLabelText('Alvázszám (VIN)')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('tab', { name: 'Határidők és szerviz' }))
  expect(screen.getByLabelText('Következő szerviz dátuma')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Jármű létrehozása' }))
  await waitFor(() => expect(done).toHaveBeenCalledOnce())
  expect(created).toHaveBeenCalledWith(tenant.id, expect.objectContaining({ make: car.make, model: car.model, data: expect.objectContaining({ bodyType: 'Estate' }) }))
  expect(upload).not.toHaveBeenCalled()
})

it('limits selection to five photos and retries only remaining uploads without duplicating the car', async () => {
  const created = vi.spyOn(api, 'createVehicle').mockResolvedValue(car)
  const first = { items: [], vehicleVersion: 2 }
  const upload = vi.spyOn(mediaApi, 'upload').mockResolvedValueOnce(first).mockRejectedValueOnce(new Error('Megszakadt feltöltés')).mockResolvedValueOnce({ items: [], vehicleVersion: 3 })
  const done = vi.fn()
  mount(<VehicleCreatePage user={user} tenant={tenant} onBack={vi.fn()} onCreated={done} />)
  await fill()
  const files = Array.from({ length: 6 }, (_, i) => new File(['pixels'], `${i}.png`, { type: 'image/png' }))
  const input = screen.getByLabelText('Járműképek kiválasztása')
  await userEvent.upload(input, files)
  expect(await screen.findByRole('alert')).toHaveTextContent('Legfeljebb öt képet')
  await userEvent.upload(input, files.slice(0, 2))
  await userEvent.click(screen.getByRole('button', { name: 'Jármű létrehozása' }))
  expect(await screen.findByText('Megszakadt feltöltés')).toBeInTheDocument()
  expect(created).toHaveBeenCalledOnce()
  expect(done).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: 'Képfeltöltés újrapróbálása' }))
  await waitFor(() => expect(done).toHaveBeenCalledWith(expect.objectContaining({ version: 3 })))
  expect(created).toHaveBeenCalledOnce()
  expect(upload.mock.calls.map(call => [call[2].name, call[3]])).toEqual([['0.png', 1], ['1.png', 2], ['1.png', 2]])
})

it('shows the colleague directory without management rights or a global-user toggle', async () => {
  const colleagues = vi.spyOn(peopleApi, 'colleagues').mockResolvedValue({ items: [{ id: 'bela', displayName: 'Béla', email: 'bela@example.test', phoneNumber: null, avatarRevision: null }], total: 1, page: 1, pageSize: 25 })
  const profile = vi.fn()
  mount(<PeopleList user={user} tenant={{ ...tenant, permissions: [] }} onProfile={profile} />)
  expect(screen.getByRole('button', { name: 'Portrék' })).toHaveAttribute('aria-pressed', 'true')
  await userEvent.click(await screen.findByRole('button', { name: 'Profil megnyitása: bela@example.test' }))
  expect(profile).toHaveBeenCalledWith('bela')
  expect(colleagues).toHaveBeenCalledWith(tenant.id, 1, '', expect.any(AbortSignal))
  expect(screen.queryByRole('switch')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Jogosultságok:/ })).not.toBeInTheDocument()
})

it('uploads and removes a personal card background and shows it behind the portrait in the directory', async () => {
  let person = { ...user, phoneNumber: null, avatarRevision: null, cardBackgroundRevision: null as string | null }
  let version = 5
  vi.spyOn(peopleApi, 'profile').mockImplementation(async () => ({ person, version, canEdit: true, canManageAccount: false, vehicles: [] }))
  vi.spyOn(peopleApi, 'colleagues').mockImplementation(async () => ({ items: [person], total: 1, page: 1, pageSize: 25 }))
  const save = vi.spyOn(peopleApi, 'saveCardBackground').mockImplementation(async () => {
    person = { ...person, cardBackgroundRevision: 'cover-v1' }; version++
    return person
  })
  const remove = vi.spyOn(peopleApi, 'deleteCardBackground').mockImplementation(async () => {
    person = { ...person, cardBackgroundRevision: null }; version++
    return person
  })
  mount(<><UserProfilePage id={user.id} actor={user} tenant={tenant} onBack={vi.fn()} />
    <PeopleList user={user} tenant={tenant} onProfile={vi.fn()} /></>)
  await userEvent.click(await screen.findByRole('button', { name: 'Profil szerkesztése' }))
  const editor = screen.getByRole('region', { name: 'Portrékártya háttere' })
  const image = new File(['GIF89a'], 'hatter.gif', { type: 'image/gif' })
  expect(within(editor).getByLabelText('Kártyaháttér feltöltése')).toHaveAttribute('accept', 'image/jpeg,image/png,image/gif')
  await userEvent.upload(within(editor).getByLabelText('Kártyaháttér feltöltése'), image)
  expect(await within(editor).findByRole('button', { name: 'Háttér eltávolítása' })).toBeVisible()
  expect(save).toHaveBeenCalledWith(image, 5)
  const heading = screen.getByRole('region', { name: 'Profil fejléc' })
  await waitFor(() => expect(heading.querySelector('img.profile-summary-background')).toHaveAttribute('src', 'blob:preview'))
  await userEvent.click(screen.getByRole('button', { name: 'Bezárás' }))
  expect(screen.queryByRole('region', { name: 'Portrékártya háttere' })).not.toBeInTheDocument()
  expect(heading.querySelector('img.profile-summary-background')).toHaveAttribute('src', 'blob:preview')
  await userEvent.click(screen.getByRole('button', { name: 'Profil szerkesztése' }))
  const reopened = screen.getByRole('region', { name: 'Portrékártya háttere' })
  const card = await screen.findByRole('button', { name: 'Profil megnyitása: anna@example.test' })
  await waitFor(() => expect(card.querySelector('img.showcase-background')).toHaveAttribute('src', 'blob:preview'))
  expect(within(card).getByRole('img', { name: 'Anna profilképe' })).toBeInTheDocument()
  await userEvent.click(within(reopened).getByRole('button', { name: 'Háttér eltávolítása' }))
  expect(remove).toHaveBeenCalledWith(6)
  await waitFor(() => expect(card.querySelector('img.showcase-background')).toBeNull())
  expect(heading.querySelector('img.profile-summary-background')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Lista' }))
  expect(await screen.findByRole('columnheader', { name: 'Felhasználó' })).toBeVisible()
})

it('allows an animated GIF avatar and refreshes the profile icon after upload', async () => {
  let version = 3
  let person = { ...user, phoneNumber: null, avatarRevision: null as string | null }
  vi.spyOn(peopleApi, 'profile').mockImplementation(async () => ({ person, version, canEdit: true, canManageAccount: false, vehicles: [] }))
  const save = vi.spyOn(peopleApi, 'avatar').mockImplementation(async () => {
    person = { ...person, avatarRevision: 'animated-avatar' }; version++
    return person
  })
  mount(<UserProfilePage id={user.id} actor={user} onBack={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Profil szerkesztése' }))
  const input = screen.getByLabelText('Profilkép feltöltése')
  expect(input).toHaveAttribute('accept', 'image/jpeg,image/png,image/gif')
  const gif = new File(['GIF89a'], 'avatar.gif', { type: 'image/gif' })
  await userEvent.upload(input, gif)
  expect(save).toHaveBeenCalledWith(user.id, gif, 3)
  await waitFor(() => expect(within(screen.getByRole('region', { name: 'Profil fejléc' })).getByRole('img', { name: 'Anna profilképe' })).toHaveAttribute('src', 'blob:preview'))
})

it('keeps the drawer open and prevents competing edits until a GIF upload finishes', async () => {
  let version = 3
  let person = { ...user, phoneNumber: null, avatarRevision: null as string | null }
  let finish!: () => void
  vi.spyOn(peopleApi, 'profile').mockImplementation(async () => ({ person, version, canEdit: true, canManageAccount: false, vehicles: [] }))
  vi.spyOn(peopleApi, 'avatar').mockImplementation(() => new Promise(resolve => {
    finish = () => { person = { ...person, avatarRevision: 'gif' }; version++; resolve(person) }
  }))
  mount(<UserProfilePage id={user.id} actor={user} onBack={vi.fn()} />)
  await userEvent.click(await screen.findByRole('button', { name: 'Profil szerkesztése' }))
  const drawer = screen.getByRole('dialog', { name: 'Profil szerkesztése' })
  const input = within(drawer).getByLabelText('Profilkép feltöltése')
  await userEvent.upload(input, new File(['GIF89a'], 'avatar.gif', { type: 'image/gif' }))
  expect(within(drawer).getByRole('button', { name: 'Bezárás' })).toBeDisabled()
  expect(within(drawer).getByRole('button', { name: 'Profil mentése' })).toBeDisabled()
  expect(within(drawer).getByLabelText('Kártyaháttér feltöltése')).toBeDisabled()
  const cancel = new Event('cancel', { bubbles: true, cancelable: true })
  fireEvent(drawer, cancel)
  expect(cancel.defaultPrevented).toBe(true)
  expect(drawer).toHaveAttribute('open')
  finish()
  await waitFor(() => expect(within(drawer).getByRole('button', { name: 'Bezárás' })).toBeEnabled())
  await userEvent.click(within(drawer).getByRole('button', { name: 'Bezárás' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

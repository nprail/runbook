import {
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query'
import { useState } from 'react'
import Markdown from 'react-markdown'
import { api, rawFetch, unwrap } from '../api/client'
import type { Role, Training } from '../api/types'
import {
  Button,
  Card,
  Chip,
  Empty,
  ErrorBox,
  Field,
  Icon,
  Input,
  Loading,
  Modal,
  PageHeader,
  Select,
  Tabs,
  Textarea,
  useToast,
  type IconName,
} from '../components/ui'
import { qk, useRoles } from '../lib/queries'

const TYPE_LABEL: Record<Training['type'], string> = {
  video: 'Video',
  file: 'File',
  markdown: 'Guide',
}
const TYPE_ICON: Record<Training['type'], IconName> = {
  video: 'video',
  file: 'file',
  markdown: 'guide',
}

export function describeAttachments(
  t: Training,
  roles: Role[],
  itemTitles: Map<string, string>,
): string {
  if (!t.attachments.length) return 'Not attached yet'
  const byRole = new Map<string, string[]>()
  for (const a of t.attachments) {
    const list = byRole.get(a.roleId) ?? []
    list.push(
      a.itemId
        ? `step "${itemTitles.get(`${a.roleId}:${a.itemId}`) ?? 'removed item'}"`
        : 'whole role',
    )
    byRole.set(a.roleId, list)
  }
  return [...byRole.entries()]
    .map(
      ([rid, parts]) =>
        `${roles.find((r) => r.id === rid)?.name ?? 'Role'} · ${parts.join(' + ')}`,
    )
    .join('; ')
}

function useItemTitles(roles: Role[]) {
  const results = useQueries({
    queries: roles.map((r) => ({
      queryKey: qk.template(r.id),
      queryFn: () =>
        unwrap(
          api.GET('/api/v1/roles/{id}/template', {
            params: { path: { id: r.id } },
          }),
        ),
    })),
  })
  const map = new Map<string, string>()
  const items = new Map<string, { itemId: string; title: string }[]>()
  results.forEach((res, i) => {
    const role = roles[i]!
    const list = (res.data?.live ?? res.data?.draft)?.items ?? []
    items.set(role.id, list)
    for (const it of list) map.set(`${role.id}:${it.itemId}`, it.title)
  })
  return { titles: map, items }
}

export function TrainingPage() {
  const roles = useRoles()
  const training = useQuery({
    queryKey: qk.training,
    queryFn: () =>
      unwrap(api.GET('/api/v1/training', { params: { query: {} } })),
  })
  const [filter, setFilter] = useState('all')
  const [editing, setEditing] = useState<Training | 'new' | null>(null)
  const [viewing, setViewing] = useState<Training | null>(null)
  const { titles, items } = useItemTitles(roles.data ?? [])

  const list = (training.data ?? []).filter(
    (t) => filter === 'all' || t.attachments.some((a) => a.roleId === filter),
  )
  return (
    <>
      <PageHeader
        eyebrow="Shown beside checklists"
        title="Training"
        actions={
          <Button variant="primary" onClick={() => setEditing('new')}>
            Add training
          </Button>
        }
      />
      <Tabs
        label="Filter by role"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: 'All' },
          ...(roles.data ?? []).map((r) => ({ value: r.id, label: r.name })),
        ]}
      />
      {training.isLoading ? (
        <Loading />
      ) : list.length === 0 ? (
        <Empty
          title="No training here yet"
          action={
            <Button onClick={() => setEditing('new')}>Add training</Button>
          }
        >
          Add a video link, upload a PDF, or write a short guide, then attach it
          to a role or a specific step.
        </Empty>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3.5">
          {list.map((t) => (
            <Card key={t.id} className="flex flex-col gap-3 p-4">
              <button
                type="button"
                onClick={() => setViewing(t)}
                className="flex h-24 items-center justify-center rounded-[10px] bg-active text-accent-2 hover:bg-hover"
                aria-label={`Open ${t.title}`}
              >
                <Icon name={TYPE_ICON[t.type]} size={32} />
              </button>
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold">{t.title}</div>
                <Chip tone="info">
                  {t.type === 'file' && t.fileName?.endsWith('.pdf')
                    ? 'File (PDF)'
                    : TYPE_LABEL[t.type]}
                </Chip>
              </div>
              <div className="text-[13px] text-muted">
                {describeAttachments(t, roles.data ?? [], titles)}
              </div>
              <div className="mt-auto flex gap-2">
                <Button size="sm" onClick={() => setEditing(t)}>
                  Edit
                </Button>
                <Button size="sm" onClick={() => setEditing(t)}>
                  Attach to…
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <TrainingDialog
          training={editing === 'new' ? null : editing}
          roles={roles.data ?? []}
          items={items}
          onClose={() => setEditing(null)}
        />
      )}
      {viewing && (
        <TrainingViewer
          training={viewing}
          onClose={() => setViewing(null)}
          fetchFile={(id) => rawFetch(`/api/v1/files/${id}`)}
        />
      )}
    </>
  )
}

type Attachment = { roleId: string; itemId: string | null }

function TrainingDialog({
  training,
  roles,
  items,
  onClose,
}: {
  training: Training | null
  roles: Role[]
  items: Map<string, { itemId: string; title: string }[]>
  onClose: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const [type, setType] = useState<Training['type']>(training?.type ?? 'video')
  const [title, setTitle] = useState(training?.title ?? '')
  const [url, setUrl] = useState(training?.url ?? '')
  const [body, setBody] = useState(training?.body ?? '')
  const [fileId, setFileId] = useState(training?.fileId ?? null)
  const [fileName, setFileName] = useState(training?.fileName ?? null)
  const [attachments, setAttachments] = useState<Attachment[]>(
    training?.attachments ?? [],
  )
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const done = () => {
    void qc.invalidateQueries({ queryKey: qk.training })
    void qc.invalidateQueries({ queryKey: ['template'] })
    onClose()
  }
  const save = useMutation({
    mutationFn: () => {
      const payload = {
        type,
        title: title.trim(),
        url: type === 'video' && url.trim() ? url.trim() : null,
        fileId: type !== 'markdown' ? fileId : null,
        body: type === 'markdown' ? body : null,
        attachments,
      }
      return training
        ? unwrap(
            api.PATCH('/api/v1/training/{id}', {
              params: { path: { id: training.id } },
              body: payload,
            }),
          )
        : unwrap(api.POST('/api/v1/training', { body: payload }))
    },
    onSuccess: () => {
      toast('Training saved')
      done()
    },
    onError: setError,
  })
  const remove = useMutation({
    mutationFn: () =>
      unwrap(
        api.DELETE('/api/v1/training/{id}', {
          params: { path: { id: training!.id } },
        }),
      ),
    onSuccess: done,
  })

  const upload = async (f: File) => {
    setUploading(true)
    setError(null)
    try {
      const fd = new FormData()
      fd.append('file', f)
      const meta = await (
        await rawFetch('/api/v1/files', { method: 'POST', body: fd })
      ).json()
      setFileId(meta.id)
      setFileName(meta.name)
      if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''))
    } catch (e) {
      setError(e)
    } finally {
      setUploading(false)
    }
  }

  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={training ? 'Edit training' : 'Add training'}
      footer={
        <>
          {training && (
            <Button
              variant="danger"
              className="mr-auto"
              busy={remove.isPending}
              onClick={() =>
                confirm('Delete this training?') && remove.mutate()
              }
            >
              Delete
            </Button>
          )}
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!title.trim() || uploading}
            busy={save.isPending}
            onClick={() => save.mutate()}
          >
            Save
          </Button>
        </>
      }
    >
      <Tabs
        label="Type"
        value={type}
        onChange={setType}
        options={[
          { value: 'video', label: 'Video' },
          { value: 'file', label: 'File' },
          { value: 'markdown', label: 'Guide' },
        ]}
      />
      <Field label="Title" htmlFor="ttitle">
        <Input
          id="ttitle"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
      </Field>
      {type === 'video' && (
        <Field
          label="Video link"
          htmlFor="turl"
          hint="YouTube, Vimeo, or a direct video URL. Or upload an MP4 below."
        >
          <Input
            id="turl"
            type="url"
            placeholder="https://youtu.be/…"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
        </Field>
      )}
      {type !== 'markdown' && (
        <Field
          label={type === 'file' ? 'File' : 'Upload a video (optional)'}
          htmlFor="tfile"
          hint={fileName ? `Uploaded: ${fileName}` : 'PDF, image or MP4'}
        >
          <input
            id="tfile"
            type="file"
            accept={
              type === 'file'
                ? 'application/pdf,image/*,video/mp4'
                : 'video/mp4'
            }
            className="text-sm text-soft file:mr-3 file:rounded-[10px] file:border file:border-line file:bg-raised file:px-3 file:py-2 file:text-sm file:font-semibold file:text-ink"
            onChange={(e) =>
              e.target.files?.[0] && void upload(e.target.files[0])
            }
          />
        </Field>
      )}
      {type === 'markdown' && (
        <Field
          label="Guide (Markdown)"
          htmlFor="tbody"
          hint="Headings, lists, bold and links are supported"
        >
          <Textarea
            id="tbody"
            rows={8}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        </Field>
      )}
      <div className="flex flex-col gap-2">
        <div className="text-[13px] font-medium text-soft">Attached to</div>
        {attachments.map((a, i) => (
          <div key={i} className="flex flex-wrap gap-2">
            <Select
              aria-label="Role"
              className="flex-1"
              value={a.roleId}
              onChange={(e) =>
                setAttachments(
                  attachments.map((x, j) =>
                    j === i ? { roleId: e.target.value, itemId: null } : x,
                  ),
                )
              }
            >
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Step"
              className="flex-1"
              value={a.itemId ?? ''}
              onChange={(e) =>
                setAttachments(
                  attachments.map((x, j) =>
                    j === i ? { ...x, itemId: e.target.value || null } : x,
                  ),
                )
              }
            >
              <option value="">Whole role</option>
              {(items.get(a.roleId) ?? []).map((it) => (
                <option key={it.itemId} value={it.itemId}>
                  Step: {it.title}
                </option>
              ))}
            </Select>
            <Button
              variant="ghost"
              aria-label="Remove attachment"
              onClick={() =>
                setAttachments(attachments.filter((_, j) => j !== i))
              }
            >
              <Icon name="x" size={18} />
            </Button>
          </div>
        ))}
        {roles.length > 0 && (
          <div>
            <Button
              size="sm"
              onClick={() =>
                setAttachments([
                  ...attachments,
                  { roleId: roles[0]!.id, itemId: null },
                ])
              }
            >
              <Icon name="plus" size={14} /> Attach to a role or step
            </Button>
          </div>
        )}
      </div>
      <ErrorBox error={error} />
    </Modal>
  )
}

/** A direct link to a video file that the browser can play inline. */
export function isDirectVideo(url: string): boolean {
  return /\.(mp4|m4v|webm|mov|ogv)(\?.*)?$/i.test(url)
}

/** YouTube/Vimeo links become privacy-friendly embeds; anything else opens as a link. */
export function embedUrl(url: string): string | null {
  try {
    const u = new URL(url)
    const host = u.hostname.replace(/^www\./, '')
    if (host === 'youtu.be')
      return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`
    if (host.endsWith('youtube.com')) {
      const id =
        u.searchParams.get('v') ??
        u.pathname.match(/\/(?:embed|shorts)\/([\w-]+)/)?.[1]
      return id ? `https://www.youtube-nocookie.com/embed/${id}` : null
    }
    if (host === 'vimeo.com') {
      const id = u.pathname.match(/\/(\d+)/)?.[1]
      return id ? `https://player.vimeo.com/video/${id}` : null
    }
  } catch {
    /* not a URL */
  }
  return null
}

export function TrainingViewer({
  training,
  onClose,
  fetchFile,
}: {
  training: Training
  onClose: () => void
  fetchFile: (id: string) => Promise<Response>
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [err, setErr] = useState<unknown>(null)
  const file = useQuery({
    queryKey: ['file-blob', training.fileId],
    enabled: !!training.fileId,
    queryFn: async () => {
      try {
        const blob = await (await fetchFile(training.fileId!)).blob()
        const u = URL.createObjectURL(blob)
        setObjectUrl(u)
        return { type: blob.type }
      } catch (e) {
        setErr(e)
        throw e
      }
    },
    staleTime: Infinity,
  })
  const embed = training.url ? embedUrl(training.url) : null
  return (
    <Modal open wide onClose={onClose} title={training.title}>
      {training.type === 'markdown' && (
        <div className="prose-guide">
          <Markdown>{training.body ?? ''}</Markdown>
        </div>
      )}
      {embed && (
        <div className="aspect-video w-full overflow-hidden rounded-[12px] bg-black">
          <iframe
            src={embed}
            title={training.title}
            className="size-full"
            allow="encrypted-media; fullscreen; picture-in-picture"
            allowFullScreen
          />
        </div>
      )}
      {training.url && !embed && isDirectVideo(training.url) && (
        <video
          src={training.url}
          controls
          playsInline
          className="w-full rounded-[12px] bg-black"
        />
      )}
      {training.url && !embed && !isDirectVideo(training.url) && (
        <a
          href={training.url}
          target="_blank"
          rel="noreferrer noopener"
          className="text-accent-2 underline"
        >
          Open video
        </a>
      )}
      {training.fileId && (
        <>
          {file.isLoading && <Loading label="Loading file" />}
          <ErrorBox error={err} />
          {objectUrl && file.data?.type.startsWith('image/') && (
            <img
              src={objectUrl}
              alt={training.title}
              className="max-h-[70vh] rounded-[12px]"
            />
          )}
          {objectUrl && file.data?.type.startsWith('video/') && (
            <video src={objectUrl} controls className="w-full rounded-[12px]" />
          )}
          {objectUrl && file.data?.type === 'application/pdf' && (
            <>
              <iframe
                src={objectUrl}
                title={training.title}
                className="h-[70vh] w-full rounded-[12px] bg-white"
              />
              <a
                href={objectUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-accent-2 underline"
                download={training.fileName ?? undefined}
              >
                Open or download the PDF
              </a>
            </>
          )}
        </>
      )}
    </Modal>
  )
}

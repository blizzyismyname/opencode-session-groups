const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

const PANEL_ID = "groups"
const UNGROUPED = "__ungrouped"
const SESSION_DRAG = "session-groups.session"
const GROUP_DRAG = "session-groups.group"

const COLORS = [
  { token: "avatar-blue", name: "Blue" },
  { token: "avatar-green", name: "Green" },
  { token: "avatar-purple", name: "Purple" },
  { token: "avatar-orange", name: "Orange" },
  { token: "avatar-cyan", name: "Cyan" },
  { token: "avatar-pink", name: "Pink" },
  { token: "avatar-yellow", name: "Yellow" },
  { token: "avatar-red", name: "Red" },
  { token: "accent", name: "Accent" },
]
const DEFAULT_COLOR = COLORS[0].token
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function defaultData() {
  return { groups: [], assignments: {}, collapsed: {}, seen: {} }
}

function normalize(raw) {
  const base = defaultData()
  if (!raw || typeof raw !== "object") return base
  const groups = []
  if (Array.isArray(raw.groups)) {
    for (const g of raw.groups) {
      if (!g || typeof g.id !== "string" || typeof g.name !== "string") continue
      if (groups.some((x) => x.id === g.id)) continue
      groups.push({
        id: g.id,
        name: g.name,
        color: typeof g.color === "string" ? g.color : DEFAULT_COLOR,
        parentId: typeof g.parentId === "string" ? g.parentId : null,
      })
    }
  }
  const ids = new Set(groups.map((g) => g.id))
  const byId = new Map(groups.map((g) => [g.id, g]))
  for (const g of groups) {
    if (g.parentId && !ids.has(g.parentId)) {
      g.parentId = null
      continue
    }
    const seen = new Set([g.id])
    let p = g.parentId
    let broken = false
    while (p) {
      if (seen.has(p)) { broken = true; break }
      seen.add(p)
      p = byId.get(p) ? byId.get(p).parentId : null
    }
    if (broken) g.parentId = null
  }
  const assignments = {}
  if (raw.assignments && typeof raw.assignments === "object") {
    for (const [k, v] of Object.entries(raw.assignments)) {
      if (typeof v === "string" && ids.has(v)) assignments[k] = v
    }
  }
  const collapsed = {}
  if (raw.collapsed && typeof raw.collapsed === "object") {
    for (const [k, v] of Object.entries(raw.collapsed)) if (v) collapsed[k] = true
  }
  const seen = {}
  if (raw.seen && typeof raw.seen === "object") {
    for (const [k, v] of Object.entries(raw.seen)) if (typeof v === "number") seen[k] = v
  }
  return { groups, assignments, collapsed, seen }
}

function sessionKeyOf(session) {
  return `${session.serverId || "local"}:${session.id}`
}

function sessionTitle(session) {
  const title = typeof session.title === "string" ? session.title.trim() : ""
  return title || "Untitled session"
}

function newId() {
  return "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

module.exports = plugin.defineWindow((ctx) => {
  const Sessions = ctx.GetService("Sessions")
  const Store = ctx.GetService("Store")
  const Tabs = ctx.GetService("Tabs")
  const Layout = ctx.GetService("Layout")
  const Dialog = ctx.GetService("Dialog")
  const Menu = ctx.GetService("Menu")
  const System = ctx.GetService("System")

  const dataStore = Store.Value("session-groups", defaultData())
  const search = ctx.CreateEditor("")

  function state() {
    return normalize(dataStore.Get())
  }

  function save(next) {
    dataStore.Set(next)
  }

  // ---------- model helpers ----------

  function findGroup(st, id) {
    return st.groups.find((g) => g.id === id) || null
  }

  function isAncestor(st, ancestorId, nodeId) {
    let cur = findGroup(st, nodeId)
    const seen = new Set()
    while (cur && cur.parentId && !seen.has(cur.id)) {
      seen.add(cur.id)
      if (cur.parentId === ancestorId) return true
      cur = findGroup(st, cur.parentId)
    }
    return false
  }

  function descendantIds(st, id) {
    const out = new Set([id])
    let grew = true
    while (grew) {
      grew = false
      for (const g of st.groups) {
        if (g.parentId && out.has(g.parentId) && !out.has(g.id)) {
          out.add(g.id)
          grew = true
        }
      }
    }
    return out
  }

  function pathNames(st, id) {
    const names = []
    const seen = new Set()
    let cur = findGroup(st, id)
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id)
      names.unshift(cur.name)
      cur = cur.parentId ? findGroup(st, cur.parentId) : null
    }
    return names
  }

  function pathLabel(st, id) {
    return pathNames(st, id).join(" / ")
  }

  function flattenGroups(st) {
    const byParent = new Map()
    for (const g of st.groups) {
      const p = g.parentId && findGroup(st, g.parentId) ? g.parentId : null
      if (!byParent.has(p)) byParent.set(p, [])
      byParent.get(p).push(g)
    }
    const out = []
    const visited = new Set()
    function walk(parentId, depth) {
      for (const g of byParent.get(parentId) || []) {
        if (visited.has(g.id)) continue
        visited.add(g.id)
        out.push({ group: g, depth })
        walk(g.id, depth + 1)
      }
    }
    walk(null, 0)
    for (const g of st.groups) if (!visited.has(g.id)) out.push({ group: g, depth: 0 })
    return out
  }

  function nextColor(st, parentId) {
    const siblings = st.groups.filter((g) => (g.parentId || null) === (parentId || null))
    const used = new Set(siblings.map((g) => g.color))
    const free = COLORS.find((c) => !used.has(c.token))
    if (free) return free.token
    return COLORS[siblings.length % COLORS.length].token
  }

  function colorOf(group) {
    return COLORS.some((c) => c.token === group.color) ? group.color : DEFAULT_COLOR
  }

  function expandAncestors(collapsed, groups, id) {
    const next = { ...collapsed }
    const seen = new Set()
    let p = id
    while (p && !seen.has(p)) {
      seen.add(p)
      delete next[p]
      const g = groups.find((x) => x.id === p)
      p = g ? g.parentId : null
    }
    return next
  }

  // ---------- mutations ----------

  async function newGroup(parentId) {
    const cur = state()
    const parent = parentId ? findGroup(cur, parentId) : null
    const title = parent ? "New subgroup" : "New group"
    const body = parent
      ? `Inside "${pathLabel(cur, parent.id)}"`
      : "Use / to create nested groups, for example Work/Client."
    const result = await Dialog.PromptAsync({ title, body, placeholder: "Group name", confirmLabel: "Create" })
    const parts = String(result == null ? "" : result).split("/").map((p) => p.trim()).filter(Boolean)
    if (!parts.length) return
    const now = state()
    const groups = now.groups.map((g) => ({ ...g }))
    let currentParent = parent && findGroup(now, parent.id) ? parent.id : null
    for (const part of parts) {
      const existing = groups.find((g) => (g.parentId || null) === currentParent && g.name.toLowerCase() === part.toLowerCase())
      if (existing) {
        currentParent = existing.id
        continue
      }
      const id = newId()
      const color = nextColor({ ...now, groups }, currentParent)
      groups.push({ id, name: part, color, parentId: currentParent })
      currentParent = id
    }
    const collapsed = expandAncestors(now.collapsed, groups, currentParent)
    save({ ...now, groups, collapsed })
  }

  async function renameGroup(id) {
    const cur = state()
    const g = findGroup(cur, id)
    if (!g) return
    const result = await Dialog.PromptAsync({ title: "Rename group", initial: g.name, confirmLabel: "Save" })
    const name = String(result == null ? "" : result).trim()
    if (!name || name === g.name) return
    const now = state()
    save({ ...now, groups: now.groups.map((x) => (x.id === id ? { ...x, name } : x)) })
  }

  async function recolorGroup(id) {
    const cur = state()
    const g = findGroup(cur, id)
    if (!g) return
    const current = colorOf(g)
    const value = await Dialog.SelectAsync({
      title: `Color of "${g.name}"`,
      options: COLORS.map((c) => ({ value: c.token, label: c.name })),
      value: current,
    })
    if (!value || value === g.color) return
    const now = state()
    save({ ...now, groups: now.groups.map((x) => (x.id === id ? { ...x, color: value } : x)) })
  }

  async function deleteGroup(id) {
    const cur = state()
    const g = findGroup(cur, id)
    if (!g) return
    const ids = descendantIds(cur, id)
    const extraGroups = ids.size - 1
    let sessionCount = 0
    for (const v of Object.values(cur.assignments)) if (ids.has(v)) sessionCount++
    const parts = []
    if (extraGroups > 0) parts.push(`${extraGroups} subgroup${extraGroups === 1 ? "" : "s"}`)
    if (sessionCount > 0) parts.push(`${sessionCount} session${sessionCount === 1 ? "" : "s"}`)
    const body = parts.length ? `It holds ${parts.join(" and ")}. They move back to Ungrouped.` : "This group is empty."
    const ok = await Dialog.ConfirmAsync({
      title: `Delete "${pathLabel(cur, id)}"?`,
      body,
      confirmLabel: "Delete",
      destructive: true,
    })
    if (!ok) return
    const now = state()
    const remove = descendantIds(now, id)
    const groups = now.groups.filter((x) => !remove.has(x.id))
    const assignments = {}
    for (const [k, v] of Object.entries(now.assignments)) if (!remove.has(v)) assignments[k] = v
    const collapsed = { ...now.collapsed }
    for (const rid of remove) delete collapsed[rid]
    save({ ...now, groups, assignments, collapsed })
  }

  function toggleCollapse(id) {
    const cur = state()
    const collapsed = { ...cur.collapsed }
    if (collapsed[id]) delete collapsed[id]
    else collapsed[id] = true
    save({ ...cur, collapsed })
  }

  function assignSession(key, groupId) {
    const cur = state()
    const assignments = { ...cur.assignments }
    if (groupId && findGroup(cur, groupId)) assignments[key] = groupId
    else delete assignments[key]
    let collapsed = cur.collapsed
    if (groupId) collapsed = expandAncestors(cur.collapsed, cur.groups, groupId)
    save({ ...cur, assignments, collapsed })
  }

  function moveGroup(dragId, targetId, placement) {
    if (!dragId || !targetId || dragId === targetId) return
    const cur = state()
    const drag = findGroup(cur, dragId)
    const target = findGroup(cur, targetId)
    if (!drag || !target) return
    if (isAncestor(cur, dragId, targetId)) return
    if (placement === "inside") {
      if (drag.parentId === targetId) return
      const groups = cur.groups.filter((g) => g.id !== dragId)
      groups.push({ ...drag, parentId: targetId })
      const collapsed = expandAncestors(cur.collapsed, groups, targetId)
      save({ ...cur, groups, collapsed })
      return
    }
    const parentId = target.parentId && findGroup(cur, target.parentId) ? target.parentId : null
    const groups = cur.groups.filter((g) => g.id !== dragId)
    const ti = groups.findIndex((g) => g.id === targetId)
    if (ti < 0) return
    groups.splice(placement === "before" ? ti : ti + 1, 0, { ...drag, parentId })
    let collapsed = cur.collapsed
    if (parentId) collapsed = expandAncestors(cur.collapsed, groups, parentId)
    save({ ...cur, groups, collapsed })
  }

  function markSeen(session) {
    if (!session) return
    const key = sessionKeyOf(session)
    const version = typeof session.messagesVersion === "number" ? session.messagesVersion : 0
    const cur = state()
    if (cur.seen[key] === version) return
    save({ ...cur, seen: { ...cur.seen, [key]: version } })
  }

  function openSession(session) {
    markSeen(session)
    Tabs.Open({
      server: session.serverId,
      sessionId: session.id,
      directory: session.directory,
      focus: true,
    })
  }

  async function moveSessionDialog(session) {
    const cur = state()
    const key = sessionKeyOf(session)
    const existing = cur.assignments[key] && findGroup(cur, cur.assignments[key]) ? cur.assignments[key] : ""
    const options = [{ value: "", label: "Ungrouped" }]
    for (const { group } of flattenGroups(cur)) {
      options.push({ value: group.id, label: pathLabel(cur, group.id) })
    }
    const picked = await Dialog.SelectAsync({
      title: "Move session to group",
      body: sessionTitle(session),
      options,
      value: existing,
      placeholder: "Filter groups…",
    })
    if (picked === null || picked === undefined || picked === existing) return
    assignSession(key, picked || null)
  }

  // ---------- menus ----------

  async function sessionMenu(session, anchor) {
    const cur = state()
    const key = sessionKeyOf(session)
    const grouped = !!(cur.assignments[key] && findGroup(cur, cur.assignments[key]))
    const items = [
      { id: "open", title: "Open" },
      { id: "move", title: "Move to group…" },
    ]
    if (grouped) items.push({ id: "remove", title: "Remove from group" })
    const choice = await Menu.OpenAsync({ ...anchor, label: sessionTitle(session), items })
    if (choice === "open") openSession(session)
    else if (choice === "move") await moveSessionDialog(session)
    else if (choice === "remove") assignSession(key, null)
  }

  async function groupMenu(id, anchor) {
    const cur = state()
    const g = findGroup(cur, id)
    if (!g) return
    const choice = await Menu.OpenAsync({
      ...anchor,
      label: g.name,
      items: [
        { id: "new", title: "New subgroup", icon: "plus" },
        { id: "rename", title: "Rename…", icon: "pencil" },
        { id: "color", title: "Color…" },
        { kind: "separator" },
        { id: "delete", title: "Delete group", icon: "trash", danger: true },
      ],
    })
    if (choice === "new") await newGroup(id)
    else if (choice === "rename") await renameGroup(id)
    else if (choice === "color") await recolorGroup(id)
    else if (choice === "delete") await deleteGroup(id)
  }

  async function optionsMenu(anchorKey) {
    const choice = await Menu.OpenAsync({
      anchorKey,
      label: "Group options",
      items: [
        { id: "expand", title: "Expand all" },
        { id: "collapse", title: "Collapse all" },
      ],
    })
    if (choice === "expand") {
      const cur = state()
      save({ ...cur, collapsed: {} })
    } else if (choice === "collapse") {
      const cur = state()
      const collapsed = { [UNGROUPED]: true }
      for (const g of cur.groups) collapsed[g.id] = true
      save({ ...cur, collapsed })
    }
  }

  // ---------- view helpers ----------

  function sessionFlags(session, seen) {
    const st = session.status
    const waiting = st === "waiting-question" || st === "waiting-permission"
    const busy = !waiting && (st === "busy" || !!session.busy)
    const error = !waiting && !busy && (st === "error" || (st === undefined && typeof session.lastErrorStatus === "number" && session.lastErrorStatus >= 400))
    const seenVersion = seen[sessionKeyOf(session)]
    const unread = !waiting && !busy && typeof seenVersion === "number" && (session.messagesVersion || 0) > seenVersion
    return { waiting, busy, error, unread }
  }

  function compareSessions(a, b, seen) {
    const rank = (s) => {
      const f = sessionFlags(s, seen)
      if (f.waiting) return 0
      if (f.unread) return 1
      if (f.busy) return 2
      return 3
    }
    const diff = rank(a) - rank(b)
    if (diff) return diff
    return (b.updated || b.created || 0) - (a.updated || a.created || 0)
  }

  function timeLabel(ms, now) {
    if (!ms) return ""
    const diff = Math.max(0, now - ms)
    const minutes = Math.floor(diff / 60000)
    if (minutes < 1) return "now"
    if (minutes < 60) return `${minutes}m`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours}h`
    const days = Math.floor(hours / 24)
    if (days < 7) return `${days}d`
    const date = new Date(ms)
    const label = `${MONTHS[date.getMonth()]} ${date.getDate()}`
    return date.getFullYear() === new Date(now).getFullYear() ? label : `${label}, ${date.getFullYear()}`
  }

  function makeStats() {
    return { count: 0, busy: false, waiting: false, error: false, unread: false }
  }

  function addToStats(stats, flags) {
    stats.count++
    stats.busy = stats.busy || flags.busy
    stats.waiting = stats.waiting || flags.waiting
    stats.error = stats.error || flags.error
    stats.unread = stats.unread || flags.unread
  }

  function mergeStats(target, source) {
    target.count += source.count
    target.busy = target.busy || source.busy
    target.waiting = target.waiting || source.waiting
    target.error = target.error || source.error
    target.unread = target.unread || source.unread
  }

  function statusBadges(stats) {
    const out = []
    if (stats.waiting) {
      out.push(ui.text("?", { key: "st-wait", size: 12, weight: "bold", color: "accent", w: 12, textAlign: "center", help: "Waiting for your answer" }))
    }
    if (stats.busy) {
      out.push(ui.loader({ key: "st-busy", size: 11, help: "Running" }))
    }
    if (stats.error) {
      out.push(ui.box({ key: "st-err", w: 7, h: 7, radius: 4, fill: "status-danger", shrink: false, help: "Last run failed" }))
    }
    if (stats.unread) {
      out.push(ui.box({ key: "st-unread", w: 7, h: 7, radius: 4, fill: "accent", shrink: false, help: "Updated since you last opened it" }))
    }
    return out
  }

  // ---------- panel render ----------

  function render(view, props) {
    const st = state()
    const now = System.Now()
    const query = (search.Text() || "").trim().toLowerCase()
    const routed = Sessions.Routed()
    const routedKey = routed ? sessionKeyOf(routed) : null
    const all = Sessions.List({ server: "*" })

    const lookup = new Map()
    for (const s of all) lookup.set(sessionKeyOf(s), s)
    const rootSessions = all.filter((s) => !s.parentId)
    const groupIds = new Set(st.groups.map((g) => g.id))

    const assignedByGroup = new Map()
    const assignedKeys = new Set()
    for (const [key, gid] of Object.entries(st.assignments)) {
      if (!groupIds.has(gid)) continue
      const s = lookup.get(key)
      if (!s || s.parentId) continue
      assignedKeys.add(key)
      if (!assignedByGroup.has(gid)) assignedByGroup.set(gid, [])
      assignedByGroup.get(gid).push(s)
    }

    const childrenByParent = new Map()
    for (const g of st.groups) {
      const p = g.parentId && groupIds.has(g.parentId) ? g.parentId : null
      if (!childrenByParent.has(p)) childrenByParent.set(p, [])
      childrenByParent.get(p).push(g)
    }

    const statCache = new Map()
    function statsFor(gid) {
      if (statCache.has(gid)) return statCache.get(gid)
      const stats = makeStats()
      for (const s of assignedByGroup.get(gid) || []) addToStats(stats, sessionFlags(s, st.seen))
      for (const c of childrenByParent.get(gid) || []) mergeStats(stats, statsFor(c.id))
      statCache.set(gid, stats)
      return stats
    }

    function sessionMatches(s) {
      if (!query) return true
      return `${sessionTitle(s)}\n${s.directory || ""}`.toLowerCase().includes(query)
    }

    const compare = (a, b) => compareSessions(a, b, st.seen)

    function renderSession(session, depth) {
      const key = sessionKeyOf(session)
      const flags = sessionFlags(session, st.seen)
      const active = routedKey === key
      const title = sessionTitle(session)
      const time = timeLabel(session.updated || session.created, now)
      const indent = 24 + Math.min(depth, 8) * 12
      return ui.dragItem({ key: "sg-sdr-" + key, group: SESSION_DRAG, data: key, label: title, w: "full" }, [
        ui.frame({
          key: "sg-sr-" + key,
          direction: "row",
          align: "center",
          gap: 6,
          w: "full",
          minH: 28,
          shrink: false,
          pl: indent,
          pr: 4,
          radius: 5,
          hoverGroup: true,
          fill: active ? "surface-selected" : undefined,
          hover: active ? "surface-selected" : "surface-hover",
          cursor: "pointer",
          role: "button",
          label: title,
          help: session.directory || title,
          onPress: () => openSession(session),
          onContextMenu: (event) => sessionMenu(session, { x: event.x, y: event.y }),
        }, [
          ...(flags.waiting
            ? [ui.text("?", { key: "sg-sw", size: 12, weight: "bold", color: "accent", w: 12, textAlign: "center", shrink: false, help: "Waiting for your answer" })]
            : flags.busy
              ? [ui.loader({ key: "sg-sb", size: 11, help: "Running" })]
              : flags.error
                ? [ui.box({ key: "sg-se", w: 7, h: 7, radius: 4, fill: "status-danger", shrink: false, help: "Last run failed" })]
                : flags.unread
                  ? [ui.box({ key: "sg-su", w: 7, h: 7, radius: 4, fill: "accent", shrink: false, help: "Updated since you last opened it" })]
                  : []),
          ui.text(title, {
            size: 13,
            weight: flags.unread || flags.waiting ? "semibold" : undefined,
            color: active ? "text-strong" : "text-base",
            grow: 1,
            minW: 0,
            truncate: true,
          }),
          ui.text(time, {
            size: 11,
            color: flags.unread ? "text-base" : "text-weaker",
            weight: flags.unread ? "medium" : undefined,
            tabular: true,
            shrink: false,
          }),
          ui.iconButton({
            key: "sg-sm-" + key,
            icon: "more",
            label: `Options for ${title}`,
            help: "Session options",
            variant: "ghost",
            size: "small",
            color: "icon-weaker",
            menuTrigger: true,
            onPress: () => sessionMenu(session, { anchorKey: "sg-sm-" + key }),
          }),
        ]),
      ])
    }

    let visibleAny = false

    function renderGroup(group, depth, inheritedHit) {
      const nameHit = !!query && group.name.toLowerCase().includes(query)
      const hitAll = inheritedHit || nameHit
      const direct = assignedByGroup.get(group.id) || []
      const shown = (hitAll ? direct.slice() : direct.filter(sessionMatches)).sort(compare)
      const childNodes = []
      for (const child of childrenByParent.get(group.id) || []) {
        const node = renderGroup(child, depth + 1, hitAll)
        if (node) childNodes.push(node)
      }
      if (query && !hitAll && !shown.length && !childNodes.length) return null
      visibleAny = true

      const collapsed = !query && !!st.collapsed[group.id]
      const stats = statsFor(group.id)
      const path = pathLabel(st, group.id)
      const indent = 4 + Math.min(depth, 6) * 12

      const headerRow = ui.frame({
        key: "sg-gh-" + group.id,
        direction: "row",
        align: "center",
        gap: 6,
        w: "full",
        h: 28,
        shrink: false,
        pl: indent,
        pr: 4,
        radius: 5,
        hoverGroup: true,
        hover: "surface-hover",
        cursor: query ? "default" : "pointer",
        role: "button",
        label: `${path}, ${stats.count} sessions`,
        help: path,
        onPress: () => { if (!query) toggleCollapse(group.id) },
        onContextMenu: (event) => groupMenu(group.id, { x: event.x, y: event.y }),
      }, [
        ui.icon(collapsed ? "chevron-right" : "chevron-down", { key: "sg-gc-" + group.id, size: 14, color: "icon-weaker", shrink: false }),
        ui.box({ key: "sg-gdot-" + group.id, w: 8, h: 8, radius: 4, fill: colorOf(group), shrink: false }),
        ui.text(group.name, { key: "sg-gn-" + group.id, size: 13, weight: "medium", color: "text-base", grow: 1, minW: 0, truncate: true }),
        ...statusBadges(stats),
        ui.text(String(stats.count), {
          key: "sg-gcnt-" + group.id,
          size: 11,
          color: stats.unread ? "accent" : "text-weaker",
          weight: stats.unread ? "medium" : undefined,
          tabular: true,
          shrink: false,
        }),
        ui.iconButton({
          key: "sg-gm-" + group.id,
          icon: "more",
          label: `Options for ${group.name}`,
          help: "Group options",
          variant: "ghost",
          size: "small",
          color: "icon-weaker",
          menuTrigger: true,
          onPress: () => groupMenu(group.id, { anchorKey: "sg-gm-" + group.id }),
        }),
      ])

      const header = ui.dropZone({
        key: "sg-gdz-" + group.id,
        group: GROUP_DRAG,
        w: "full",
        onDrop: (event) => {
          if (!event.data || event.data === group.id) return
          moveGroup(event.data, group.id, event.placement || "inside")
        },
      }, [
        ui.dragItem({ key: "sg-gdi-" + group.id, group: GROUP_DRAG, data: group.id, label: path, w: "full" }, [headerRow]),
      ])

      const body = []
      if (!collapsed) {
        for (const s of shown) body.push(renderSession(s, depth + 1))
        for (const node of childNodes) body.push(node)
        if (!shown.length && !childNodes.length && !query) {
          body.push(ui.text("Empty — drag sessions here", {
            key: "sg-ge-" + group.id,
            size: 11,
            color: "text-weaker",
            pl: indent + 26,
            py: 4,
          }))
        }
      }

      return ui.dropZone({
        key: "sg-gz-" + group.id,
        group: SESSION_DRAG,
        w: "full",
        onDrop: (event) => {
          if (event.data) assignSession(event.data, group.id)
        },
      }, [
        ui.col({ key: "sg-gcol-" + group.id, w: "full", gap: 1 }, [header, ...body]),
      ])
    }

    const listChildren = []
    const rootGroups = childrenByParent.get(null) || []
    for (const group of rootGroups) {
      const node = renderGroup(group, 0, false)
      if (node) listChildren.push(node)
    }

    const ungrouped = rootSessions.filter((s) => !assignedKeys.has(sessionKeyOf(s)))
    const ungroupedShown = (query ? ungrouped.filter(sessionMatches) : ungrouped.slice()).sort(compare)
    const ungroupedStats = makeStats()
    for (const s of ungrouped) addToStats(ungroupedStats, sessionFlags(s, st.seen))

    const showUngrouped = !query || ungroupedShown.length > 0
    if (showUngrouped) {
      if (ungroupedShown.length) visibleAny = true
      const unCollapsed = !query && !!st.collapsed[UNGROUPED]
      const unHeader = ui.row({
        key: "sg-ug-header",
        align: "center",
        gap: 6,
        w: "full",
        h: 28,
        shrink: false,
        pl: 4,
        pr: 4,
        radius: 5,
        hoverGroup: true,
        hover: "surface-hover",
        cursor: query ? "default" : "pointer",
        role: "button",
        label: `Ungrouped, ${ungrouped.length} sessions`,
        onPress: () => { if (!query) toggleCollapse(UNGROUPED) },
      }, [
        ui.icon(unCollapsed ? "chevron-right" : "chevron-down", { key: "sg-ug-chev", size: 14, color: "icon-weaker", shrink: false }),
        ui.icon("folder", { key: "sg-ug-folder", size: 13, color: "icon-weaker", shrink: false }),
        ui.text("Ungrouped", { key: "sg-ug-title", size: 12, weight: "medium", color: "text-weak", grow: 1, minW: 0, truncate: true }),
        ...statusBadges(ungroupedStats),
        ui.text(String(ungrouped.length), {
          key: "sg-ug-cnt",
          size: 11,
          color: ungroupedStats.unread ? "accent" : "text-weaker",
          weight: ungroupedStats.unread ? "medium" : undefined,
          tabular: true,
          shrink: false,
        }),
      ])
      const unBody = unCollapsed ? [] : ungroupedShown.map((s) => renderSession(s, 0))
      listChildren.push(ui.dropZone({
        key: "sg-ug-zone",
        group: SESSION_DRAG,
        w: "full",
        onDrop: (event) => {
          if (event.data) assignSession(event.data, null)
        },
      }, [
        ui.col({ key: "sg-ug-col", w: "full", gap: 1 }, [unHeader, ...unBody]),
      ]))
    }

    let listContent
    if (!st.groups.length && !ungrouped.length) {
      listContent = [
        ui.col({ key: "sg-empty", w: "full", pad: 16, gap: 8, align: "center" }, [
          ui.icon("groups", { size: 28, color: "icon-weaker" }),
          ui.text("No groups yet", { size: 13, weight: "medium", color: "text-weak" }),
          ui.text("Press + to create a group, then drag sessions into it.", { size: 12, color: "text-weaker", textAlign: "center" }),
          ui.button({ text: "New group", icon: "plus", size: "small", variant: "neutral", onPress: () => newGroup(null) }),
        ]),
      ]
    } else if (!listChildren.length) {
      listContent = [
        ui.col({ key: "sg-nomatch", w: "full", pad: 16, align: "center" }, [
          ui.text(`No sessions match "${search.Text().trim()}"`, { size: 12, color: "text-weaker", textAlign: "center" }),
        ]),
      ]
    } else {
      listContent = listChildren
    }

    const header = ui.row({ key: "sg-header", align: "center", gap: 4, w: "full" }, [
      ui.field({
        key: "sg-search",
        editor: search,
        placeholder: "Search sessions…",
        size: "small",
        clearable: !!search.Text(),
        icon: "search",
        grow: 1,
        minW: 0,
      }),
      ui.iconButton({
        key: "sg-new",
        icon: "plus",
        label: "New group",
        help: "New group",
        variant: "ghost",
        size: "small",
        onPress: () => newGroup(null),
      }),
      ui.iconButton({
        key: "sg-options",
        icon: "more",
        label: "Group options",
        help: "Expand or collapse all groups",
        variant: "ghost",
        size: "small",
        menuTrigger: true,
        onPress: () => optionsMenu("sg-options"),
      }),
    ])

    return ui.col({ key: "sg-root", w: "full", h: "full", fill: "bg-base", px: 8, pt: 8, gap: 6 }, [
      header,
      ui.divider({ key: "sg-div" }),
      ui.col({ key: "sg-list", grow: 1, minH: 0, w: "full", scrollY: true, gap: 2, py: 2, pr: 4 }, listContent),
      ui.text("Drag a session onto a group to move it. Right-click a session or group for options.", {
        key: "sg-hint",
        size: 11,
        color: "text-weaker",
        px: 4,
        pb: 4,
      }),
    ])
  }

  // ---------- contributions ----------

  ctx.AddPanel({
    id: PANEL_ID,
    title: "Session Groups",
    description: "Organize sessions into colored groups and subgroups",
    icon: "groups",
    order: 25,
    width: 300,
    mobile: { title: "Session Groups", order: 60, kind: "menu", icon: "groups" },
    render,
  })

  ctx.AddCommand({
    id: "open",
    title: "Session Groups: Open panel",
    description: "Organize sessions into colored groups and subgroups",
    slash: { name: "groups" },
    requiresSession: true,
    run: () => Layout.OpenPanel(PANEL_ID),
  })

  ctx.AddCommand({
    id: "new-group",
    title: "Session Groups: New group",
    run: () => newGroup(null),
  })

  ctx.AddSlot({
    id: "panel-button",
    at: "session.panel.end",
    order: 25,
    render: (view, props) => {
      const sessionId = props.sessionId
      if (!sessionId) return null
      const open = Layout.PanelState(PANEL_ID, sessionId) !== "closed"
      return ui.iconButton({
        key: "sg-panel-button",
        icon: "groups",
        variant: "ghost",
        size: "small",
        label: "Session Groups",
        help: open ? "Hide Session Groups" : "Open Session Groups",
        pressed: open,
        onPress: () => Layout.TogglePanel(PANEL_ID, { sessionId }),
      })
    },
  })

  Sessions.Changed.Connect((changedSession) => {
    const routed = Sessions.Routed()
    if (routed && changedSession && routed.id === changedSession.id && routed.serverId === changedSession.serverId) {
      markSeen(changedSession)
    }
  })

  Sessions.RoutedChanged.Connect((session) => {
    if (session) markSeen(session)
  })
})

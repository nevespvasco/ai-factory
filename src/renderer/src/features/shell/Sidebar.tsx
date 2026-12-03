import { Icon } from '@/components/Icon'
import { IconButton } from '@/components/Button'
import { Kbd } from '@/components/Kbd'
import { Link } from '@/components/Link'
import { Tooltip } from '@/components/Tooltip'
import { PAGE_SHORTCUTS } from '@/features/palette/commands'
import { useRoute } from '@/lib/router'
import { useCatalog } from '@/state/catalog'
import { useAwaitingCount, useRuns } from '@/state/runs'
import { useUi } from '@/state/ui'

const RECENT_LIMIT = 5

export function Sidebar() {
  const route = useRoute()
  const collapsed = useUi((s) => s.sidebarCollapsed)
  const toggleSidebar = useUi((s) => s.toggleSidebar)
  const openPalette = useUi((s) => s.openPalette)
  const setNewFactoryOpen = useUi((s) => s.setNewFactoryOpen)
  const factories = useCatalog((s) => s.factories.data)
  const awaiting = useAwaitingCount()
  const live = useRuns((s) => s.live)

  const pinned = factories.filter((f) => f.pinned)
  const recent = factories.filter((f) => !f.pinned).slice(0, RECENT_LIMIT)
  const activeFactoryId = route.page === 'factory' ? route.id : undefined
  const runningFactoryIds = new Set(
    Object.values(live)
      .filter((l) => l.run.status === 'running' || l.run.status === 'awaiting-approval')
      .map((l) => l.run.factoryId)
  )

  const factoryLink = (id: string, name: string) => (
    <li key={id}>
      <Link
        to={{ page: 'factory', id, tab: 'run' }}
        className={`sidebar__link${activeFactoryId === id ? ' is-active' : ''}`}
        aria-current={activeFactoryId === id ? 'page' : undefined}
        title={name}
      >
        <span className="sidebar__link-label truncate">{name}</span>
        {runningFactoryIds.has(id) ? <span className="sidebar__live" role="img" aria-label="Running" /> : null}
      </Link>
    </li>
  )

  return (
    <aside className={`sidebar${collapsed ? ' sidebar--collapsed' : ''}`} aria-label="Sidebar">
      <div className="sidebar__top">
        <div className="sidebar__brand" aria-hidden={collapsed || undefined}>
          <span className="sidebar__logo"><Icon name="zap" size={14} /></span>
          <span className="sidebar__name">AI Factory</span>
        </div>
        <IconButton
          icon="sidebar"
          label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          shortcut="mod+b"
          size="sm"
          onClick={toggleSidebar}
          tooltipSide={collapsed ? 'right' : 'bottom'}
        />
      </div>

      <Tooltip label="Search or run…" shortcut="mod+k" side="right">
        <button type="button" className="sidebar__search" onClick={() => openPalette()} aria-label="Open command palette">
          <Icon name="search" />
          <span className="sidebar__search-label">Search or run…</span>
          <Kbd shortcut="mod+k" />
        </button>
      </Tooltip>

      <nav className="sidebar__nav" aria-label="Main">
        <ul>
          {PAGE_SHORTCUTS.map((p) => {
            const current = route.page === p.route.page
            const badge = p.route.page === 'history' ? awaiting : 0
            return (
              <li key={p.route.page}>
                <Tooltip label={p.label} shortcut={p.key} side={collapsed ? 'right' : 'top'}>
                  <Link
                    to={p.route}
                    className={`sidebar__link sidebar__link--nav${current ? ' is-active' : ''}`}
                    aria-current={current ? 'page' : undefined}
                    aria-label={collapsed ? p.label : undefined}
                  >
                    <Icon name={p.icon} size={17} />
                    <span className="sidebar__link-label">{p.label}</span>
                    {badge > 0 ? (
                      <span className="sidebar__badge" aria-label={`${badge} awaiting approval`}>{badge}</span>
                    ) : null}
                  </Link>
                </Tooltip>
              </li>
            )
          })}
        </ul>
      </nav>

      {!collapsed ? (
        <div className="sidebar__lists">
          <button type="button" className="sidebar__new" onClick={() => setNewFactoryOpen(true)}>
            <Icon name="plus" /> New factory <Kbd shortcut="mod+n" />
          </button>
          {pinned.length > 0 ? (
            <section aria-labelledby="sb-pinned">
              <h2 id="sb-pinned" className="sidebar__heading">Pinned</h2>
              <ul>{pinned.map((f) => factoryLink(f.id, f.name))}</ul>
            </section>
          ) : null}
          {recent.length > 0 ? (
            <section aria-labelledby="sb-recent">
              <h2 id="sb-recent" className="sidebar__heading">Recent</h2>
              <ul>{recent.map((f) => factoryLink(f.id, f.name))}</ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </aside>
  )
}

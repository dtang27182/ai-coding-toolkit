interface DiffRow {
  kind: 'context' | 'add' | 'delete' | 'header' | 'hunk'
  text: string
  oldLine?: number
  newLine?: number
}

export function parseDslDiff(patch: string): DiffRow[] {
  const rows: DiffRow[] = []
  let oldLine = 0
  let newLine = 0
  let oldEnd = 0
  let newEnd = 0

  for (const line of patch.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
    if (hunk) {
      oldLine = Number(hunk[1])
      oldEnd = oldLine + Number(hunk[2] ?? 1)
      newLine = Number(hunk[3])
      newEnd = newLine + Number(hunk[4] ?? 1)
      rows.push({ kind: 'hunk', text: line })
    } else if (oldLine < oldEnd && line.startsWith('-')) {
      rows.push({ kind: 'delete', text: line.slice(1), oldLine: oldLine++ })
    } else if (newLine < newEnd && line.startsWith('+')) {
      rows.push({ kind: 'add', text: line.slice(1), newLine: newLine++ })
    } else if (oldLine < oldEnd && newLine < newEnd && (line.startsWith(' ') || line === '')) {
      rows.push({ kind: 'context', text: line.slice(1), oldLine: oldLine++, newLine: newLine++ })
    } else if (line !== '') {
      rows.push({ kind: 'header', text: line })
    }
  }
  return rows
}

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

/**
 * Text view for a UI DSL diff or a single UI DSL file. The toolbar goes into
 * toolbarHost (the panel itself when none is given).
 */
export function mountDslDiff(panel: HTMLElement, toolbarHost: HTMLElement = panel) {
  const toolbar = document.createElement('div')
  toolbar.className = 'dsl-diff-toolbar'
  toolbar.setAttribute('role', 'toolbar')
  toolbar.setAttribute('aria-label', 'Text view controls')
  toolbar.innerHTML = `
      <span class="dsl-line-count"></span>
      <div class="dsl-diff-stats"><span class="plus"></span><span class="minus"></span></div>
      <span class="dsl-change-counter" aria-live="polite"></span>
      <button class="control-button" type="button" data-previous title="Previous change">↑ Prev</button>
      <button class="control-button" type="button" data-next title="Next change">↓ Next</button>
      <button class="control-button" type="button" data-wrap aria-pressed="false" title="Wrap long lines (Alt/Option+Z)">Wrap</button>`
  panel.innerHTML = `
    <div class="dsl-diff-area">
      <div class="dsl-diff-scroll" tabindex="0" role="region" aria-label="Diff lines">
        <div class="dsl-diff-content"></div>
        <div class="dsl-diff-spacer" aria-hidden="true"></div>
      </div>
      <button class="dsl-diff-minimap" type="button" aria-label="Scroll through changes in this file">
        <span class="dsl-minimap-track">
          <span class="dsl-minimap-marks"></span>
          <span class="dsl-minimap-viewport"></span>
        </span>
      </button>
    </div>`
  if (toolbarHost === panel) panel.prepend(toolbar)
  else toolbarHost.append(toolbar)

  const select = <T extends HTMLElement>(selector: string) => (panel.querySelector<T>(selector) ?? toolbar.querySelector<T>(selector))!
  const scroll = select('.dsl-diff-scroll')
  const content = select('.dsl-diff-content')
  const spacer = select('.dsl-diff-spacer')
  const counter = select('.dsl-change-counter')
  const previous = select<HTMLButtonElement>('[data-previous]')
  const next = select<HTMLButtonElement>('[data-next]')
  const wrap = select<HTMLButtonElement>('[data-wrap]')
  const minimap = select<HTMLButtonElement>('.dsl-diff-minimap')
  const track = select('.dsl-minimap-track')
  const marks = select('.dsl-minimap-marks')
  const viewport = select('.dsl-minimap-viewport')
  let changeStarts: HTMLElement[] = []

  function changeTarget(direction: -1 | 1) {
    const tops = changeStarts.map((row) => Math.max(0, row.offsetTop - 12))
    if (direction === 1) {
      return tops.find((top) => top > scroll.scrollTop + 2)
    } else if (direction === -1) {
      return tops.reverse().find((top) => top < scroll.scrollTop - 2)
    }
  }

  function updateNavigation() {
    const atBottom = scroll.scrollTop + scroll.clientHeight >= scroll.scrollHeight - 2
    const reference = scroll.scrollTop + (atBottom ? scroll.clientHeight - 40 : 16)
    let current = 0
    changeStarts.forEach((row, index) => {
      if (row.offsetTop <= reference) current = index + 1
    })
    counter.textContent = changeStarts.length > 0 ? `Change ${current || '–'} of ${changeStarts.length}` : 'No changes'
    previous.disabled = changeTarget(-1) === undefined
    next.disabled = changeTarget(1) === undefined

    const size = content.offsetHeight > 0 ? Math.min(1, scroll.clientHeight / content.offsetHeight) : 1
    const top = size < 1 ? Math.min(1 - size, Math.max(0, (scroll.scrollTop - content.offsetTop) / content.offsetHeight)) : 0
    viewport.style.top = `${top * 100}%`
    viewport.style.height = `${size * 100}%`
  }

  function fit() {
    spacer.style.height = `${changeStarts.length > 0 ? Math.max(0, scroll.clientHeight - 80) : 0}px`
    updateNavigation()
  }

  function toggleWrap() {
    const wrapping = scroll.classList.toggle('wrap-lines')
    if (wrapping) scroll.scrollLeft = 0
    wrap.classList.toggle('active', wrapping)
    wrap.setAttribute('aria-pressed', String(wrapping))
    fit()
  }

  function stepChange(direction: -1 | 1) {
    const target = changeTarget(direction)
    if (target !== undefined) scroll.scrollTo({ top: target, behavior: 'smooth' })
  }

  scroll.addEventListener('scroll', updateNavigation)
  previous.addEventListener('click', () => stepChange(-1))
  next.addEventListener('click', () => stepChange(1))
  wrap.addEventListener('click', toggleWrap)
  minimap.addEventListener('click', (event) => {
    if (event.detail === 0) {
      stepChange(1)
    } else {
      const bounds = track.getBoundingClientRect()
      const fraction = Math.min(1, Math.max(0, (event.clientY - bounds.top) / bounds.height))
      const top = content.offsetTop + fraction * content.offsetHeight - scroll.clientHeight / 2
      scroll.scrollTo({ top: Math.max(0, top), behavior: 'smooth' })
    }
  })
  window.addEventListener('keydown', (event) => {
    if (!panel.hidden && event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyZ') {
      event.preventDefault()
      toggleWrap()
    }
  })
  new ResizeObserver(fit).observe(scroll)

  function setSourceMode(source: boolean) {
    panel.classList.toggle('source-mode', source)
    toolbar.classList.toggle('source-mode', source)
  }

  function show(patch: string, preserveScroll: boolean) {
    const { scrollTop, scrollLeft } = scroll
    setSourceMode(false)
    const rows = parseDslDiff(patch)
    let added = 0
    let removed = 0
    const runs: string[] = []
    const isChange = (row?: DiffRow) => row?.kind === 'add' || row?.kind === 'delete'

    content.innerHTML = rows.map((row, index) => {
      const text = escapeHtml(row.text)
      if (row.kind === 'header' || row.kind === 'hunk') {
        return `<div class="dsl-diff-${row.kind}">${text}</div>`
      } else {
        if (row.kind === 'add') added += 1
        else if (row.kind === 'delete') removed += 1
        if (isChange(row) && rows[index - 1]?.kind !== row.kind) {
          let end = index + 1
          while (rows[end]?.kind === row.kind) end += 1
          runs.push(`<span class="${row.kind}" style="top:${index / rows.length * 100}%;height:${(end - index) / rows.length * 100}%"></span>`)
        }
        const changeStart = isChange(row) && !isChange(rows[index - 1]) ? ' data-change-block' : ''
        return `<div class="dsl-diff-row ${row.kind}"${changeStart}>
          <span class="dsl-line-number old-number">${row.oldLine ?? ''}</span>
          <span class="dsl-line-number new-number">${row.newLine ?? ''}</span>
          <span class="dsl-diff-marker">${row.kind === 'add' ? '+' : row.kind === 'delete' ? '−' : ''}</span>
          <code>${text || '&nbsp;'}</code>
        </div>`
      }
    }).join('')
    if (rows.length === 0) content.innerHTML = '<p class="dsl-diff-message">No changes between the UI DSL files.</p>'
    changeStarts = [...content.querySelectorAll<HTMLElement>('[data-change-block]')]
    select('.plus').textContent = `+${added}`
    select('.minus').textContent = `−${removed}`
    marks.innerHTML = runs.join('')
    minimap.hidden = changeStarts.length === 0
    scroll.scrollTo(preserveScroll ? scrollLeft : 0, preserveScroll ? scrollTop : 0)
    fit()
  }

  /** Shows one UI DSL file with line numbers, without change navigation. */
  function showSource(source: string, preserveScroll: boolean) {
    const { scrollTop, scrollLeft } = scroll
    setSourceMode(true)
    const lines = source.replace(/\r?\n$/, '').split(/\r?\n/)
    content.innerHTML = lines.map((line, index) => `<div class="dsl-diff-row source">
          <span class="dsl-line-number">${index + 1}</span>
          <code>${escapeHtml(line) || '&nbsp;'}</code>
        </div>`).join('')
    changeStarts = []
    marks.innerHTML = ''
    minimap.hidden = true
    select('.dsl-line-count').textContent = `${lines.length} lines`
    scroll.scrollTo(preserveScroll ? scrollLeft : 0, preserveScroll ? scrollTop : 0)
    fit()
  }

  return { show, showSource, toolbar }
}

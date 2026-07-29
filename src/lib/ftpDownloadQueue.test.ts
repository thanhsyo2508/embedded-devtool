import { describe, expect, it } from 'vitest'
import { assignQueueSlot, resolveQueueDestinations, type QueueSlotItem } from './ftpDownloadQueue'

describe('resolveQueueDestinations', () => {
  it('joins the destination folder with each basename (forward-slash folder)', () => {
    const result = resolveQueueDestinations(
      [{ path: '/remote/a.txt', name: 'a.txt' }],
      '/home/user/downloads',
    )
    expect(result).toEqual([
      { remotePath: '/remote/a.txt', name: 'a.txt', localPath: '/home/user/downloads/a.txt' },
    ])
  })

  it('joins with a backslash when the destination folder is Windows-style', () => {
    const result = resolveQueueDestinations(
      [{ path: '/remote/a.txt', name: 'a.txt' }],
      'C:\\Users\\me\\Downloads',
    )
    expect(result[0].localPath).toBe('C:\\Users\\me\\Downloads\\a.txt')
  })

  it('suffixes same-batch basename collisions before the extension', () => {
    const result = resolveQueueDestinations(
      [
        { path: '/a/config.json', name: 'config.json' },
        { path: '/b/config.json', name: 'config.json' },
        { path: '/c/config.json', name: 'config.json' },
      ],
      '/dest',
    )
    expect(result.map((r) => r.name)).toEqual(['config.json', 'config (2).json', 'config (3).json'])
  })

  it('does not suffix distinct names', () => {
    const result = resolveQueueDestinations(
      [
        { path: '/a.txt', name: 'a.txt' },
        { path: '/b.txt', name: 'b.txt' },
      ],
      '/dest',
    )
    expect(result.map((r) => r.name)).toEqual(['a.txt', 'b.txt'])
  })
})

describe('assignQueueSlot', () => {
  function item(
    id: string,
    status: QueueSlotItem['status'],
    connection: QueueSlotItem['connection'] = null,
  ): QueueSlotItem {
    return { id, status, connection }
  }

  it('assigns nothing for an empty queue', () => {
    expect(assignQueueSlot([], 1)).toEqual([])
  })

  it('assigns the primary connection to the first pending item with maxSlots=1', () => {
    const queue = [item('a', 'pending'), item('b', 'pending')]
    expect(assignQueueSlot(queue, 1)).toEqual([{ id: 'a', connection: 'primary' }])
  })

  it('assigns both connections with maxSlots=2', () => {
    const queue = [item('a', 'pending'), item('b', 'pending'), item('c', 'pending')]
    expect(assignQueueSlot(queue, 2)).toEqual([
      { id: 'a', connection: 'primary' },
      { id: 'b', connection: 'secondary' },
    ])
  })

  it('only fills the free connection when one is already active', () => {
    const queue = [item('a', 'active', 'primary'), item('b', 'pending')]
    expect(assignQueueSlot(queue, 2)).toEqual([{ id: 'b', connection: 'secondary' }])
  })

  it('assigns nothing when both connections are busy', () => {
    const queue = [
      item('a', 'active', 'primary'),
      item('b', 'active', 'secondary'),
      item('c', 'pending'),
    ]
    expect(assignQueueSlot(queue, 2)).toEqual([])
  })

  it('ignores done/error items when computing busy connections', () => {
    const queue = [item('a', 'done', 'primary'), item('b', 'pending')]
    expect(assignQueueSlot(queue, 1)).toEqual([{ id: 'b', connection: 'primary' }])
  })
})

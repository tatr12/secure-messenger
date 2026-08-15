function normalizedSearch(value) {
  return String(value || '').trim().toLocaleLowerCase('ru-RU');
}

export function buildForwardTargets({
  chatPartners = [],
  contacts = [],
  userCache = {},
  userProfiles = {},
  historyPartners = [],
  currentUsername,
  query = '',
}) {
  const contactsByUsername = new Map(
    contacts.map((contact) => [contact.username, contact]),
  );
  const knownConversationPartners = new Set(historyPartners);
  const knownContactPartners = new Set(contacts.map((contact) => contact.username));
  const search = normalizedSearch(query);
  const usernames = new Set([
    ...chatPartners.filter((username) => (
      knownConversationPartners.has(username) || knownContactPartners.has(username)
    )),
    ...historyPartners,
    ...contacts.map((contact) => contact.username),
  ]);

  return Array.from(usernames)
    .filter((username) => username && username !== currentUsername)
    .map((username) => {
      const profile = userProfiles[username] || contactsByUsername.get(username);
      const displayName = profile?.display_name || userCache[username] || username;
      return {
        username,
        displayName,
        avatarUrl: profile?.avatar_url,
        online: profile?.is_online === true,
      };
    })
    .filter(({ username, displayName }) => (
      !search || `${displayName} ${username} @${username}`
        .toLocaleLowerCase('ru-RU')
        .includes(search)
    ));
}

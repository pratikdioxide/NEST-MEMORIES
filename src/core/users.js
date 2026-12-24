/* The only two accounts. Passwords live in environment variables, never in code. */
export const USERS = {
  pratik: { id: 'pratik', name: 'Pratik', initial: 'P', role: 'admin' },
  ashish: { id: 'ashish', name: 'Ashish', initial: 'A', role: 'member' },
};
export const USER_LIST = Object.values(USERS);
export const isAdmin = (user) => (typeof user === 'string' ? USERS[user]?.role : user?.role) === 'admin';
/* Everything that existed before accounts were added belongs to Pratik. */
export const ownerOf = (item) => (item && USERS[item.owner] ? item.owner : 'pratik');
export const userByName = (name) => USER_LIST.find((u) => u.name === name) || null;

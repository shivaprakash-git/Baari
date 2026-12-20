const api = process.env.BAARI_SAMPLE_API || 'http://127.0.0.1:3001';
const web = process.env.BAARI_SAMPLE_WEB || 'http://127.0.0.1:5173';
async function request(path, body, session) {
  const response = await fetch(api + path, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(session ? { authorization: `Bearer ${session}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`${path} returned ${response.status}`);
  return response.json();
}
const start = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(Date.now() - 10 * 60000));
const queue = await request('/queues', {
  name: 'Demo General Hospital · OPD Registration',
  serviceStart: start, pin: '2468',
  places: [{ name: 'Sample indoor waiting hall', walkingMinutes: 5, note: 'Demonstration only' }],
});
const tokens = [];
for (let i = 0; i < 12; i++) {
  tokens.push(await request(`/queues/${queue.queueId}/tokens`, { joinKey: queue.joinKey }));
}
const state = await request(`/queues/${queue.queueId}`, undefined, queue.operatorToken);
await request(`/queues/${queue.queueId}/next`, { version: state.version }, queue.operatorToken);
console.log(JSON.stringify({
  hub: `${web}/q/${queue.queueId}`,
  board: `${web}/q/${queue.queueId}/board`,
  operator: `${web}/q/${queue.queueId}/operator`,
  patient: `${web}/t/${tokens.at(-1).tokenId}`,
  join: `${web}/q/${queue.queueId}/join?k=${queue.joinKey}`,
  operatorPin: '2468',
}, null, 2));

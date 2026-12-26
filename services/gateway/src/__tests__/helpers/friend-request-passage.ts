type SendingClient = { readonly friendRequest: { readonly create: (args: never) => Promise<unknown> } };

/**
 * Le `$transaction` d'un double qui envoie des demandes. La ligne de passage (`createUnlessStanding`) s'y pose et s'y
 * retire sans atteindre `friendRequest.create` : un témoin n'y compte que de vraies demandes.
 */
export const withFriendRequestPassage = <T extends SendingClient>(client: T) => {
  const create = async (args: { readonly data: { readonly id?: string; readonly status?: string } }) =>
    args.data.status === 'passage' ? { id: args.data.id } : client.friendRequest.create(args as never);
  return Object.assign(client, {
    $transaction: async (run: (tx: unknown) => Promise<unknown>) =>
      run({ ...client, friendRequest: { ...client.friendRequest, create, delete: async () => ({}) } }),
  });
};

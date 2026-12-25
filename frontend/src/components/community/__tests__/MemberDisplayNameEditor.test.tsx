import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemberDisplayNameEditor } from '../MemberDisplayNameEditor';
import * as membersHook from '@/hooks/useCommunityMembers';

jest.mock('@/hooks/useCommunityMembers');

const useSet = membersHook.useSetDisplayName as jest.Mock;
const address = 'G' + 'A'.repeat(55);

function setup(
  props: Partial<React.ComponentProps<typeof MemberDisplayNameEditor>> = {},
  state = {}
) {
  const setDisplayName = jest.fn().mockResolvedValue({ stellar_address: address });
  useSet.mockReturnValue({ setDisplayName, submitting: false, error: null, ...state });
  render(
    <MemberDisplayNameEditor
      communityId="c1"
      address={address}
      currentName={null}
      isSelf
      isAdmin={false}
      {...props}
    />
  );
  return { setDisplayName };
}

describe('MemberDisplayNameEditor', () => {
  it('renders nothing for a non-admin looking at someone else', () => {
    setup({ isSelf: false, isAdmin: false, currentName: 'Amina' });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('renders nothing for an admin when the other member has no name to clear', () => {
    setup({ isSelf: false, isAdmin: true, currentName: null });
    expect(screen.queryByRole('button')).toBeNull();
  });

  it("lets an admin clear, but never set, another member's name", async () => {
    const { setDisplayName } = setup({ isSelf: false, isAdmin: true, currentName: 'Rude name' });

    expect(screen.queryByRole('button', { name: /edit name|set name/i })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Clear name' }));

    expect(setDisplayName).toHaveBeenCalledWith(address, null);
  });

  it('lets a member set their own name', async () => {
    const { setDisplayName } = setup();

    await userEvent.click(screen.getByRole('button', { name: 'Set name' }));
    await userEvent.type(screen.getByLabelText(/display name/i), '  Amina ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(setDisplayName).toHaveBeenCalledWith(address, 'Amina');
    expect(screen.queryByLabelText(/display name/i)).toBeNull();
  });

  it('limits input length to the API maximum', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Set name' }));

    expect(screen.getByLabelText(/display name/i)).toHaveAttribute('maxlength', '32');
  });

  it('does not submit an empty name', async () => {
    const { setDisplayName } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Set name' }));
    await userEvent.type(screen.getByLabelText(/display name/i), '   ');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(setDisplayName).not.toHaveBeenCalled();
  });

  it('keeps the form open and shows the error when saving fails', async () => {
    const { setDisplayName } = setup({}, { error: 'Member not found' });
    setDisplayName.mockResolvedValue(null);

    await userEvent.click(screen.getByRole('button', { name: 'Set name' }));
    await userEvent.type(screen.getByLabelText(/display name/i), 'Amina');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(screen.getByLabelText(/display name/i)).toBeInTheDocument();
    expect(screen.getByText('Member not found')).toBeInTheDocument();
  });

  it('offers edit and clear when the member already has a name', () => {
    setup({ currentName: 'Amina' });
    expect(screen.getByRole('button', { name: 'Edit name' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear name' })).toBeInTheDocument();
  });
});

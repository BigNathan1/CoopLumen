import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { api } from '@/lib/api';
import { CreateProposalForm } from '../CreateProposalForm';

jest.mock('@/lib/api', () => ({
  api: { post: jest.fn() },
}));

const mockedPost = api.post as jest.Mock;

const baseProps = { communityId: 'community-1' };

function renderForm(props: Partial<Parameters<typeof CreateProposalForm>[0]> = {}) {
  return render(<CreateProposalForm {...baseProps} {...props} />);
}

describe('CreateProposalForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedPost.mockResolvedValue({ id: 'prop-1', status: 'active' });
  });

  it('shows a validation error when the title is blank', () => {
    renderForm();

    fireEvent.click(screen.getByRole('button', { name: /create proposal/i }));

    expect(screen.getByText(/title is required/i)).toBeInTheDocument();
    expect(mockedPost).not.toHaveBeenCalled();
  });

  it('submits the payload and clears the form on success', async () => {
    const onCreated = jest.fn();
    renderForm({ onCreated });

    const title = screen.getByLabelText(/title/i);
    fireEvent.input(title, { target: { value: 'Raise the quorum' } });
    fireEvent.click(screen.getByRole('button', { name: /create proposal/i }));

    await act(async () => {});

    expect(mockedPost).toHaveBeenCalledWith('/api/v1/proposals', {
      communityId: 'community-1',
      title: 'Raise the quorum',
      description: undefined,
      type: 'general',
      quorumPercent: 50,
      votingDurationHours: 24,
    });
    expect(onCreated).toHaveBeenCalledWith({ id: 'prop-1', status: 'active' });
    expect(title).toHaveValue('');
  });

  it('shows the API error when submission fails', async () => {
    mockedPost.mockRejectedValue(new Error('Community not found'));
    renderForm();

    fireEvent.input(screen.getByLabelText(/title/i), { target: { value: 'Anything' } });
    fireEvent.click(screen.getByRole('button', { name: /create proposal/i }));

    await act(async () => {});

    expect(screen.getByRole('alert')).toHaveTextContent(/community not found/i);
  });

  it('disables the submit button while submitting', async () => {
    let resolveSubmit: (value: unknown) => void;
    mockedPost.mockImplementation(() => new Promise((resolve) => (resolveSubmit = resolve)));

    renderForm();

    fireEvent.input(screen.getByLabelText(/title/i), { target: { value: 'Pending proposal' } });
    fireEvent.click(screen.getByRole('button', { name: /create proposal/i }));

    const submit = screen.getByRole('button', { name: /create proposal/i });
    expect(submit).toBeDisabled();

    await act(async () => {
      resolveSubmit!(undefined);
    });

    expect(submit).not.toBeDisabled();
    expect(mockedPost).toHaveBeenCalledTimes(1);
  });

  it('calls onCancel when the cancel button is clicked', () => {
    const onCancel = jest.fn();
    renderForm({ onCancel });

    fireEvent.click(screen.getByRole('button', { name: /cancel/i }));

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

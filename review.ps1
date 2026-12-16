# Open lazygit on the backend or frontend repo to review changes side by side.
#   .\review.ps1 backend
#   .\review.ps1 frontend
# Inside lazygit, Ctrl+R switches between the two repos once both have been opened.
param([ValidateSet('backend', 'frontend')][string]$Repo = 'backend')

lazygit -p (Join-Path $PSScriptRoot "call_agent_$Repo")

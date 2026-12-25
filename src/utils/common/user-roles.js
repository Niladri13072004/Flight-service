function rolesFor(user) {
    return [...new Set([user.role, ...(user.additionalRoles || [])])];
}

module.exports = { rolesFor };
